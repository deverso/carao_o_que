"""Retorno de voz nativo: liga, controla e desliga o processo `app.voice.engine`.

O áudio roda em outro processo (sem disputar o GIL com o servidor). Este serviço manda os
efeitos e, a cada 20 ms, a nota da melodia original no ponto em que o PC está tocando (a
afinação suave puxa para ela); e guarda o último estado que o processo informou (nota
cantada, nível, latência), que a UI lê para a pontuação e os medidores.
"""

from __future__ import annotations

import atexit
import json
import logging
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from typing import Any

from app.config import BACKEND_DIR
from app.models import (
    Melody,
    PlaybackState,
    VoiceDevices,
    VoiceParams,
    VoiceStart,
    VoiceStatus,
)

log = logging.getLogger(__name__)

REFERENCE_EVERY_S = 0.02
# A UI lê o estado a cada 50 ms; sem leitura por esse tempo, desliga a voz. Fechar a aba já
# desliga na hora (DELETE com keepalive); isto é só a rede de segurança. Precisa passar de
# 1 min: com a janela atrás de outra, o Chrome segura os timers da página (1 por segundo e,
# depois de 5 min escondida, 1 por minuto), e a voz não pode cair no meio da música.
ABANDONED_AFTER_S = 90.0
LIVE_FIELDS = ("note", "level_db", "latency", "underruns", "load", "input_levels_db")
# Mesmos presets do navegador (frontend/src/mic/engine.ts).
PRESETS: dict[str, dict[str, float]] = {
    "off": {"reverb": 0.0, "reverb_decay": 1.0, "echo": 0.0},
    "light": {"reverb": 0.18, "reverb_decay": 1.2, "echo": 0.0},
    "studio": {
        "reverb": 0.28,
        "reverb_decay": 1.8,
        "echo": 0.12,
        "echo_delay": 0.12,
        "echo_feedback": 0.15,
    },
    "stage": {
        "reverb": 0.38,
        "reverb_decay": 2.8,
        "echo": 0.22,
        "echo_delay": 0.28,
        "echo_feedback": 0.32,
    },
}


def engine_params(params: VoiceParams) -> dict[str, Any]:
    """Converte os ajustes da UI nos parâmetros da cadeia de DSP."""
    return {
        **PRESETS.get(params.preset, PRESETS["light"]),
        "compressor": params.compressor,
        "auto_target_db": params.auto_target_db,
        "trim_db": params.trim_db,
        "tune": params.tune,
        "tune_strength": params.tune_strength,
        "inputs": [i.model_dump() for i in params.inputs],
    }


def kill_tree(proc: subprocess.Popen[str]) -> None:
    """Mata o processo e os filhos. No Windows o python.exe do venv é um lançador que abre o
    Python de verdade como filho: matar só o lançador deixava o filho segurando o aparelho."""
    if sys.platform == "win32":
        subprocess.run(
            ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
            capture_output=True,
            check=False,
        )
    proc.kill()
    try:
        proc.wait(timeout=2)
    except subprocess.TimeoutExpired:
        log.warning("voz nativa: o processo %s não saiu", proc.pid)


class VoiceService:
    def __init__(
        self,
        playback: Callable[[], PlaybackState],
        melody: Callable[[str], Melody | None],
        fake: bool = False,
    ) -> None:
        self._playback = playback
        self._melody = melody
        self._fake = fake
        self._lock = threading.Lock()
        # Ligar/desligar um de cada vez: dois "ligar" juntos (página recarregada) criavam um
        # processo novo sem fechar o anterior, e os dois brigavam pelo aparelho.
        self._switch = threading.RLock()
        self._proc: subprocess.Popen[str] | None = None
        self._status = VoiceStatus()
        self._ready = threading.Event()
        self._melodies: dict[str, Melody | None] = {}
        self._reference: float | None = None
        self._last_poll = time.monotonic()
        self.abandoned_after_s = ABANDONED_AFTER_S
        atexit.register(self.stop)

    # ------------------------------------------------------------ processo
    def _command(self, *extra: str) -> list[str]:
        cmd = [sys.executable, "-m", "app.voice.engine", *extra]
        if self._fake:
            cmd.append("--fake")
        return cmd

    def devices(self) -> VoiceDevices:
        if self._fake:
            return VoiceDevices(
                available=True,
                hostapi="simulado",
                devices=[
                    {"name": "Mic simulado", "inputs": 2, "outputs": 0, "sample_rate": 48000},
                    {"name": "Fone simulado", "inputs": 0, "outputs": 2, "sample_rate": 48000},
                ],
            )
        try:
            out = subprocess.run(
                self._command("--list"),
                capture_output=True,
                text=True,
                timeout=15,
                cwd=BACKEND_DIR,
            )
        except (OSError, subprocess.SubprocessError) as exc:
            return VoiceDevices(available=False, reason=str(exc))
        lines = [line for line in out.stdout.splitlines() if line.strip()]
        data: dict[str, Any] = json.loads(lines[-1]) if lines else {}
        if data.get("type") == "devices":
            return VoiceDevices(available=True, hostapi=data["hostapi"], devices=data["devices"])
        reason = data.get("message") or out.stderr.strip().splitlines()[-1:] or ["erro"]
        if isinstance(reason, list):
            reason = reason[0]
        if "sounddevice" in reason or "PortAudio" in reason:
            reason = (
                'Falta instalar o áudio nativo: no backend, rode pip install -e ".[voice]" '
                "e reinicie o servidor."
            )
        return VoiceDevices(available=False, reason=reason)

    def _send(self, message: dict[str, Any]) -> None:
        proc = self._proc
        if proc is None or proc.stdin is None or proc.poll() is not None:
            return
        try:
            proc.stdin.write(json.dumps(message) + "\n")
            proc.stdin.flush()
        except (OSError, ValueError):
            pass

    def start(self, config: VoiceStart, wait_s: float = 5.0) -> VoiceStatus:
        with self._switch:
            return self._start(config, wait_s)

    def _start(self, config: VoiceStart, wait_s: float) -> VoiceStatus:
        self.stop()
        with self._lock:
            self._ready.clear()
            self._status = VoiceStatus(state="starting")
            self._proc = subprocess.Popen(
                self._command(),
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                bufsize=1,
                cwd=BACKEND_DIR,
            )
            proc = self._proc
        threading.Thread(target=self._read, args=(proc,), daemon=True).start()
        threading.Thread(target=self._read_errors, args=(proc,), daemon=True).start()
        threading.Thread(target=self._reference_loop, args=(proc,), daemon=True).start()
        payload = config.model_dump()
        payload["params"] = engine_params(config.params)
        self._last_poll = time.monotonic()
        self._send({"cmd": "start", "config": payload})
        self._ready.wait(wait_s)
        return self.status()

    def update(self, params: VoiceParams) -> VoiceStatus:
        self._send({"cmd": "params", "params": engine_params(params)})
        return self.status()

    def stop(self) -> None:
        with self._switch:
            with self._lock:
                proc, self._proc = self._proc, None
                self._status = VoiceStatus()
            if proc is None:
                return
            self._send_to(proc, {"cmd": "quit"})
            try:
                proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                kill_tree(proc)

    @staticmethod
    def _send_to(proc: subprocess.Popen[str], message: dict[str, Any]) -> None:
        try:
            if proc.stdin and proc.poll() is None:
                proc.stdin.write(json.dumps(message) + "\n")
                proc.stdin.flush()
                proc.stdin.close()
        except (OSError, ValueError):
            pass

    def status(self) -> VoiceStatus:
        self._last_poll = time.monotonic()
        with self._lock:
            status = self._status.model_copy()
        status.reference = self._reference
        return status

    # ------------------------------------------------------------ threads
    def _read(self, proc: subprocess.Popen[str]) -> None:
        assert proc.stdout is not None
        for line in proc.stdout:
            try:
                msg = json.loads(line)
            except ValueError:
                continue
            kind = msg.pop("type", None)
            with self._lock:
                if proc is not self._proc:
                    return
                if kind == "ready":
                    self._status = VoiceStatus(state="running", **msg)
                    self._ready.set()
                elif kind == "status" and self._status.state == "running":
                    live = {k: msg.get(k) for k in LIVE_FIELDS if k in msg}
                    self._status = VoiceStatus(**{**self._status.model_dump(), **live})
                elif kind == "error":
                    self._status = VoiceStatus(state="error", error=msg.get("message"))
                    self._ready.set()
                elif kind == "log":
                    log.info("voz nativa: %s", msg.get("message"))
        with self._lock:
            if proc is self._proc and self._status.state != "error":
                self._status = VoiceStatus(state="error", error="O áudio nativo parou.")
            self._ready.set()

    def _read_errors(self, proc: subprocess.Popen[str]) -> None:
        assert proc.stderr is not None
        tail: list[str] = []
        for line in proc.stderr:
            tail = (tail + [line.rstrip()])[-5:]
            log.warning("voz nativa: %s", line.rstrip())
        with self._lock:
            if proc is self._proc and self._status.state == "starting":
                self._status = VoiceStatus(state="error", error=tail[-1] if tail else None)

    def _melody_for(self, video_id: str) -> Melody | None:
        if video_id not in self._melodies:
            # Lê do disco uma vez por música (o arquivo pode chegar depois: tenta de novo).
            melody = self._melody(video_id)
            if melody is None:
                return None
            self._melodies = {video_id: melody}
        return self._melodies[video_id]

    def reference_now(self) -> float | None:
        state = self._playback()
        if not state.playing or not state.video_id:
            return None
        melody = self._melody_for(state.video_id)
        if melody is None:
            return None
        index = round(state.position_s * 1000 / melody.hop_ms)
        if 0 <= index < len(melody.notes):
            return melody.notes[index]
        return None

    def _reference_loop(self, proc: subprocess.Popen[str]) -> None:
        stop = threading.Event()
        last: float | None | str = "unset"
        while proc.poll() is None and proc is self._proc:
            if time.monotonic() - self._last_poll > self.abandoned_after_s:
                log.info("voz nativa: a página parou de acompanhar; desligando")
                self.stop()
                break
            try:
                note = self.reference_now()
            except Exception:  # noqa: BLE001 - sem referência a afinação usa o semitom
                note = None
            self._reference = note
            if note != last:
                last = note
                self._send({"cmd": "reference", "midi": note})
            stop.wait(REFERENCE_EVERY_S)
        self._reference = None
