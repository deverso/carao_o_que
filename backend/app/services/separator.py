"""Separação vocal com Demucs, com fallback explícito de GPU para CPU."""

from __future__ import annotations

import importlib.util
import logging
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Protocol

from app.config import Settings
from app.services.cache import VOCALS
from app.services.system import detect_separation

log = logging.getLogger(__name__)


class SeparationError(RuntimeError):
    pass


class Separator(Protocol):
    def separate(self, source: Path, instrumental_out: Path) -> str:
        """Gera `instrumental_out`. Retorna o dispositivo efetivamente usado."""
        ...


def resolve_device(requested: str) -> str:
    if requested != "auto":
        return requested
    return detect_separation().device or "cpu"


class DemucsSeparator:
    """Roda `python -m demucs` em subprocesso.

    O subprocesso libera toda a memória de GPU ao terminar e permite repetir
    na CPU se a GPU falhar (ex.: falta de VRAM).
    """

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def _command(self, source: Path, out_dir: Path, device: str) -> list[str]:
        return [
            sys.executable,
            "-m",
            "demucs",
            "--two-stems",
            "vocals",
            "--other-method",
            "add",
            "-n",
            self.settings.demucs_model,
            "-d",
            device,
            "--filename",
            "{stem}.{ext}",
            "-o",
            str(out_dir),
            str(source),
        ]

    def _run(self, source: Path, out_dir: Path, device: str) -> Path:
        cmd = self._command(source, out_dir, device)
        log.info("Demucs: separando %s em %s", source.name, device)
        env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=self.settings.demucs_timeout_s,
                check=False,
                env=env,
            )
        except subprocess.TimeoutExpired as exc:
            raise SeparationError(
                f"Demucs excedeu {self.settings.demucs_timeout_s}s em {device}"
            ) from exc
        if proc.returncode != 0:
            tail = "\n".join((proc.stderr or proc.stdout).strip().splitlines()[-15:])
            raise SeparationError(f"Demucs falhou em {device} (código {proc.returncode}):\n{tail}")
        result = out_dir / self.settings.demucs_model / "no_vocals.wav"
        if not result.is_file():
            raise SeparationError(f"Demucs terminou sem gerar {result}")
        return result

    def separate(self, source: Path, instrumental_out: Path) -> str:
        if importlib.util.find_spec("demucs") is None:
            raise SeparationError(
                'Demucs não está instalado. No backend rode: pip install -e ".[separation]"'
            )
        device = resolve_device(self.settings.demucs_device)
        if device == "cpu":
            log.warning("Separação vocal na CPU: GPU indisponível, isso pode levar minutos.")

        with tempfile.TemporaryDirectory(dir=instrumental_out.parent, prefix="demucs-") as tmp:
            out_dir = Path(tmp)
            try:
                result = self._run(source, out_dir, device)
            except SeparationError as exc:
                if device == "cpu":
                    raise
                log.warning("Falha na separação em %s; tentando na CPU. Motivo: %s", device, exc)
                device = "cpu"
                result = self._run(source, out_dir, device)
            tmp_target = instrumental_out.with_suffix(".wav.tmp")
            shutil.move(str(result), tmp_target)
            os.replace(tmp_target, instrumental_out)
            # A voz isolada serve para sincronizar a letra automaticamente.
            vocals = result.parent / "vocals.wav"
            if vocals.is_file():
                shutil.move(str(vocals), instrumental_out.parent / VOCALS)
        return device
