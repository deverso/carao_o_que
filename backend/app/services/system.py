"""Detecção de dependências de sistema: yt-dlp, ffmpeg e dispositivo de separação."""

from __future__ import annotations

import importlib.util
import logging
import shutil
import subprocess
from functools import lru_cache

from app.models import SeparationStatus, ToolStatus

log = logging.getLogger(__name__)


@lru_cache
def check_yt_dlp() -> ToolStatus:
    try:
        from yt_dlp import YoutubeDL
        from yt_dlp.version import __version__ as version
    except ImportError:
        return ToolStatus(available=False, detail="pacote yt-dlp não instalado")

    from app.services.youtube import JS_RUNTIMES

    try:
        with YoutubeDL({"quiet": True, "js_runtimes": JS_RUNTIMES}) as ydl:
            runtimes = [r.info for r in ydl._js_runtimes.values() if r and r.info]
    except Exception as exc:  # noqa: BLE001 - API interna do yt-dlp pode mudar
        log.warning("não foi possível detectar runtime JS do yt-dlp: %s", exc)
        return ToolStatus(available=True, version=version, detail="runtime JS não verificado")
    if not runtimes:
        return ToolStatus(
            available=False,
            version=version,
            detail="nenhum runtime JS (deno/node) encontrado: o YouTube vai falhar",
        )
    js = runtimes[0]
    return ToolStatus(
        available=True, version=version, path=js.path, detail=f"runtime JS: {js.name} {js.version}"
    )


@lru_cache
def check_ffmpeg() -> ToolStatus:
    path = shutil.which("ffmpeg")
    if not path:
        return ToolStatus(
            available=False,
            detail="ffmpeg não encontrado no PATH (necessário para yt-dlp e Demucs)",
        )
    try:
        out = subprocess.run(
            [path, "-version"], capture_output=True, text=True, timeout=10, check=False
        ).stdout
        first = out.splitlines()[0] if out else ""
        version = first.split(" ")[2] if first.startswith("ffmpeg version") else first or None
    except (OSError, subprocess.SubprocessError) as exc:
        return ToolStatus(available=False, path=path, detail=f"falha ao executar: {exc}")
    return ToolStatus(available=True, version=version, path=path)


@lru_cache
def detect_separation() -> SeparationStatus:
    """Resultado em cache: importar o torch leva alguns segundos."""
    demucs = importlib.util.find_spec("demucs") is not None
    if importlib.util.find_spec("torch") is None:
        return SeparationStatus(
            demucs_available=demucs,
            torch_available=False,
            detail='PyTorch não instalado. Rode: pip install -e ".[separation]"',
        )
    try:
        import torch
    except Exception as exc:  # noqa: BLE001 - qualquer falha de import deve ser reportada
        return SeparationStatus(
            demucs_available=demucs, torch_available=False, detail=f"erro ao importar torch: {exc}"
        )

    if torch.cuda.is_available():
        return SeparationStatus(
            demucs_available=demucs,
            torch_available=True,
            device="cuda",
            gpu_name=torch.cuda.get_device_name(0),
        )
    mps = getattr(torch.backends, "mps", None)
    if mps is not None and mps.is_available():
        return SeparationStatus(demucs_available=demucs, torch_available=True, device="mps")
    return SeparationStatus(
        demucs_available=demucs,
        torch_available=True,
        device="cpu",
        detail="GPU não disponível: a separação vai rodar na CPU (vários minutos por música)",
    )
