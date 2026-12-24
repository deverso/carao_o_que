"""Processo do retorno de voz nativo: `python -m app.voice.engine`.

Roda separado do backend para o áudio não disputar o GIL com o servidor (e com o Demucs).
Conversa por linhas JSON:

    stdin  ← {"cmd": "start", "config": {...}} | {"cmd": "params", "params": {...}}
             (params.inputs = [{"on": bool, "gain_db": float}, ...]: uma por entrada do mic)
             {"cmd": "reference", "midi": 64.0 | null} | {"cmd": "quit"}
    stdout → {"type": "ready", "latency": {...}, ...} | {"type": "status", ...}
             {"type": "error", "message": "..."}

`--list` imprime os aparelhos e sai. `--fake` troca o áudio por um seno gerado em tempo
real (testes e máquinas sem placa de som).

No Windows usa WASAPI: o microfone pode abrir em modo exclusivo (menor atraso, o Windows
não mexe no som); o fone, por padrão, em modo compartilhado com buffer baixo, para a
música do navegador continuar saindo nele.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import threading
import time
from dataclasses import fields
from typing import Any

import numpy as np

from app.voice.dsp import VoiceChain, VoiceParams

STATUS_EVERY_S = 0.05
_print_lock = threading.Lock()


def emit(message: dict[str, Any]) -> None:
    with _print_lock:
        sys.stdout.write(json.dumps(message) + "\n")
        sys.stdout.flush()


MAX_INPUTS = 2
SILENT_DB = -100.0


def input_gains(inputs: list[dict[str, Any]] | None, channels: int) -> np.ndarray:
    """Ganho de cada entrada do aparelho (interface de 2 canais: Mic 1 = esquerdo, Mic 2 =
    direito). Entradas desligadas valem 0; sem configuração, todas somam com ganho 1."""
    gains = np.ones(channels, dtype=np.float32)
    for i, item in enumerate((inputs or [])[:channels]):
        on = bool(item.get("on", True))
        gain_db = float(item.get("gain_db", 0.0))
        gains[i] = 10 ** (gain_db / 20) if on else 0.0
    return gains


def params_from(data: dict[str, Any] | None) -> VoiceParams:
    names = {f.name for f in fields(VoiceParams)}
    return VoiceParams(**{k: v for k, v in (data or {}).items() if k in names})


class Ring:
    """Fila de amostras entre o callback do microfone e o do fone (aparelhos diferentes)."""

    def __init__(self, capacity: int, target: int) -> None:
        self.buffer = np.zeros(capacity, dtype=np.float32)
        self.capacity = capacity
        self.target = target
        self.read_pos = 0
        self.write_pos = 0
        self.lock = threading.Lock()
        self.underruns = 0
        self.dropped = 0
        # Depois de um corte, espera juntar `target` amostras antes de voltar a tocar
        # (senão cada bloco chega no limite e corta de novo).
        self.priming = True

    @property
    def fill(self) -> int:
        return self.write_pos - self.read_pos

    def write(self, data: np.ndarray) -> None:
        with self.lock:
            n = len(data)
            idx = (self.write_pos + np.arange(n)) % self.capacity
            self.buffer[idx] = data
            self.write_pos += n
            # Relógios diferentes no mic e no fone: se acumular, joga fora o excesso
            # (senão o atraso cresceria com o tempo).
            if self.fill > self.target * 3:
                skip = self.fill - self.target
                self.read_pos += skip
                self.dropped += skip

    def read(self, n: int) -> np.ndarray:
        with self.lock:
            out = np.zeros(n, dtype=np.float32)
            if self.priming:
                if self.fill < self.target:
                    return out
                self.priming = False
            available = min(n, self.fill)
            if available:
                idx = (self.read_pos + np.arange(available)) % self.capacity
                out[:available] = self.buffer[idx]
                self.read_pos += available
            if available < n:
                self.underruns += 1
                self.priming = True
            return out


class Engine:
    def __init__(self, config: dict[str, Any], fake: bool = False) -> None:
        self.config = config
        self.fake = fake
        self.block = int(config.get("block_size") or 256)
        self.chain: VoiceChain | None = None
        self.ring: Ring | None = None
        self.streams: list[Any] = []
        self.running = False
        self.pending = np.zeros(0, dtype=np.float32)
        self.callback_load = 0.0
        self.info: dict[str, Any] = {}
        self._fake_thread: threading.Thread | None = None
        self.channels = 1
        self.gains = np.ones(1, dtype=np.float32)
        self._inputs: list[dict[str, Any]] | None = (config.get("params") or {}).get("inputs")
        # Maior nível de cada entrada desde o último status (antes do ganho, para o medidor).
        self._peaks = np.full(1, SILENT_DB)
        self._peaks_lock = threading.Lock()

    def _set_channels(self, channels: int) -> None:
        self.channels = channels
        self.gains = input_gains(self._inputs, channels)
        self._peaks = np.full(channels, SILENT_DB)

    def set_inputs(self, inputs: list[dict[str, Any]] | None) -> None:
        self._inputs = inputs
        self.gains = input_gains(inputs, self.channels)

    # ------------------------------------------------------------ aparelhos
    @staticmethod
    def list_devices() -> dict[str, Any]:
        import sounddevice as sd

        hostapis = sd.query_hostapis()
        wasapi = next((i for i, h in enumerate(hostapis) if "WASAPI" in h["name"]), None)
        api = wasapi if wasapi is not None else sd.default.hostapi
        api_info = hostapis[api]
        devices = []
        for index, d in enumerate(sd.query_devices()):
            if d["hostapi"] != api:
                continue
            devices.append(
                {
                    "name": d["name"],
                    "inputs": d["max_input_channels"],
                    "outputs": d["max_output_channels"],
                    "sample_rate": d["default_samplerate"],
                    "default_input": index == api_info.get("default_input_device"),
                    "default_output": index == api_info.get("default_output_device"),
                }
            )
        return {"hostapi": api_info["name"], "devices": devices}

    def _find(self, sd: Any, name: str | None, kind: str) -> int:
        hostapis = sd.query_hostapis()
        wasapi = next((i for i, h in enumerate(hostapis) if "WASAPI" in h["name"]), None)
        api = wasapi if wasapi is not None else sd.default.hostapi
        key = "max_input_channels" if kind == "input" else "max_output_channels"
        candidates = [
            (i, d) for i, d in enumerate(sd.query_devices()) if d["hostapi"] == api and d[key] > 0
        ]
        if name:
            for i, d in candidates:
                if d["name"] == name:
                    return i
            for i, d in candidates:
                if name.lower() in d["name"].lower():
                    return i
            raise RuntimeError(f"aparelho não encontrado: {name}")
        default = hostapis[api].get(f"default_{kind}_device", -1)
        if default is not None and default >= 0:
            return int(default)
        if candidates:
            return candidates[0][0]
        raise RuntimeError(f"nenhum aparelho de {'entrada' if kind == 'input' else 'saída'}")

    # ------------------------------------------------------------ áudio
    def _mix(self, frames: np.ndarray) -> np.ndarray:
        """Bloco (amostras × entradas) → voz mono: soma as entradas com o ganho de cada uma."""
        rms = np.sqrt(np.mean(frames * frames, axis=0)) + 1e-12
        levels = 20 * np.log10(rms)
        with self._peaks_lock:
            np.maximum(self._peaks, levels, out=self._peaks)
        return (frames @ self.gains).astype(np.float32, copy=False)

    def _process_input(self, mono: np.ndarray) -> None:
        assert self.chain is not None and self.ring is not None
        started = time.perf_counter()
        data = np.concatenate([self.pending, mono]) if len(self.pending) else mono
        b = self.block
        usable = len(data) - len(data) % b
        for i in range(0, usable, b):
            self.ring.write(self.chain.process(data[i : i + b]))
        self.pending = data[usable:].copy()
        spent = time.perf_counter() - started
        budget = len(mono) / self.chain.sample_rate
        self.callback_load = 0.9 * self.callback_load + 0.1 * (spent / budget)

    def start(self) -> None:
        cfg = self.config
        params = params_from(cfg.get("params"))
        if self.fake:
            sr = 48000
            self.chain = VoiceChain(sr, self.block, params)
            self.ring = Ring(sr, self.block * 2)
            self._set_channels(MAX_INPUTS)
            self.info = {
                "mode": "simulado",
                "input": "seno 220 Hz",
                "output": "nenhum",
                "sample_rate": sr,
                "input_latency_ms": 0.0,
                "output_latency_ms": 0.0,
                "exclusive_input": False,
                "exclusive_output": False,
                "input_channels": self.channels,
            }
            self.running = True
            self._fake_thread = threading.Thread(target=self._fake_loop, daemon=True)
            self._fake_thread.start()
            return

        import sounddevice as sd

        in_idx = self._find(sd, cfg.get("input_device"), "input")
        out_idx = self._find(sd, cfg.get("output_device"), "output")
        in_dev = sd.query_devices(in_idx)
        out_dev = sd.query_devices(out_idx)
        sr = int(in_dev["default_samplerate"])
        if int(out_dev["default_samplerate"]) != sr:
            raise RuntimeError(
                f"Microfone em {sr} Hz e fone em {int(out_dev['default_samplerate'])} Hz: "
                "deixe os dois na mesma taxa (Painel de Som do Windows → Avançado)."
            )
        in_ch = max(1, min(MAX_INPUTS, in_dev["max_input_channels"]))
        out_ch = max(1, min(2, out_dev["max_output_channels"]))
        self.chain = VoiceChain(sr, self.block, params)
        self.ring = Ring(sr, self.block * 2)
        self._set_channels(in_ch)
        is_wasapi = "WASAPI" in sd.query_hostapis(in_dev["hostapi"])["name"]

        def extra(exclusive: bool) -> Any:
            return sd.WasapiSettings(exclusive=exclusive) if is_wasapi else None

        def on_input(indata, frames, _time, status):  # noqa: ANN001
            self._process_input(self._mix(indata))

        def on_output(outdata, frames, _time, status):  # noqa: ANN001
            assert self.ring is not None
            outdata[:] = self.ring.read(frames)[:, None]

        def open_stream(kind: str, exclusive: bool) -> tuple[Any, bool]:
            cls = sd.InputStream if kind == "input" else sd.OutputStream
            kwargs = dict(
                device=in_idx if kind == "input" else out_idx,
                samplerate=sr,
                blocksize=self.block,
                channels=in_ch if kind == "input" else out_ch,
                dtype="float32",
                latency="low",
                callback=on_input if kind == "input" else on_output,
            )
            if exclusive and is_wasapi:
                try:
                    return cls(extra_settings=extra(True), **kwargs), True
                except Exception as exc:  # noqa: BLE001 - cai para o modo compartilhado
                    emit({"type": "log", "message": f"{kind} exclusivo falhou: {exc}"})
            return cls(extra_settings=extra(False), **kwargs), False

        ostream, out_excl = open_stream("output", bool(cfg.get("exclusive_output")))
        istream, in_excl = open_stream("input", bool(cfg.get("exclusive_input", True)))
        self.streams = [ostream, istream]
        ostream.start()
        istream.start()
        self.running = True
        self.info = {
            "mode": "WASAPI" if is_wasapi else sd.query_hostapis(in_dev["hostapi"])["name"],
            "input": in_dev["name"],
            "output": out_dev["name"],
            "sample_rate": sr,
            "input_latency_ms": round(float(istream.latency) * 1000, 1),
            "output_latency_ms": round(float(ostream.latency) * 1000, 1),
            "exclusive_input": in_excl,
            "exclusive_output": out_excl,
            "input_channels": in_ch,
        }

    def _fake_loop(self) -> None:
        assert self.chain is not None and self.ring is not None
        sr = self.chain.sample_rate
        n = 0
        period = self.block / sr
        next_at = time.perf_counter()
        while self.running:
            t = np.arange(n, n + self.block)
            # Entrada 1: seno de 220 Hz; entrada 2: silêncio (como um mic só ligado).
            frames = np.zeros((self.block, self.channels), dtype=np.float32)
            frames[:, 0] = 0.2 * np.sin(2 * np.pi * 220 * t / sr)
            self._process_input(self._mix(frames))
            self.ring.read(self.block)
            n += self.block
            next_at += period
            time.sleep(max(0.0, next_at - time.perf_counter()))

    def latency(self) -> dict[str, float]:
        assert self.chain is not None
        sr = self.chain.sample_rate
        block_ms = self.block / sr * 1000
        ring_ms = (self.ring.target if self.ring else 0) / sr * 1000
        tune_ms = self.chain.latency_s * 1000
        parts = {
            "input_ms": float(self.info.get("input_latency_ms", 0.0)),
            "block_ms": round(block_ms, 1),
            "buffer_ms": round(ring_ms, 1),
            "tune_ms": round(tune_ms, 1),
            "output_ms": float(self.info.get("output_latency_ms", 0.0)),
        }
        parts["total_ms"] = round(sum(parts.values()), 1)
        return parts

    def input_levels(self) -> list[float]:
        """Nível de cada entrada desde a última leitura (dBFS) e recomeça a medir."""
        with self._peaks_lock:
            levels = [round(max(SILENT_DB, float(v)), 1) for v in self._peaks]
            self._peaks[:] = SILENT_DB
        return levels

    def status(self) -> dict[str, Any]:
        chain = self.chain
        ring = self.ring
        note = chain.note if chain else None
        return {
            "input_levels_db": self.input_levels(),
            "type": "status",
            "note": None if note is None or math.isnan(note) else round(note, 2),
            "level_db": round(chain.level_db, 1) if chain else None,
            "latency": self.latency() if chain else None,
            "underruns": ring.underruns if ring else 0,
            "dropped": ring.dropped if ring else 0,
            "load": round(self.callback_load, 2),
        }

    def stop(self) -> None:
        self.running = False
        for stream in self.streams:
            try:
                stream.stop()
                stream.close()
            except Exception:  # noqa: BLE001
                pass
        self.streams = []


def raise_priority() -> None:
    """No Windows, prioridade alta: o áudio não espera o navegador ou o Demucs."""
    if sys.platform != "win32":
        return
    try:
        import ctypes

        kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
        kernel32.SetPriorityClass(kernel32.GetCurrentProcess(), 0x00000080)  # HIGH
    except Exception:  # noqa: BLE001 - sem isso só fica com a prioridade normal
        pass


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--list", action="store_true")
    parser.add_argument("--fake", action="store_true")
    args = parser.parse_args(argv)

    if args.list:
        try:
            emit({"type": "devices", **Engine.list_devices()})
        except Exception as exc:  # noqa: BLE001
            emit({"type": "error", "message": str(exc)})
            return 1
        return 0

    raise_priority()
    engine: Engine | None = None
    stop_status = threading.Event()

    def status_loop() -> None:
        while not stop_status.wait(STATUS_EVERY_S):
            if engine is not None and engine.running:
                emit(engine.status())

    threading.Thread(target=status_loop, daemon=True).start()

    for line in sys.stdin:
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        cmd = msg.get("cmd")
        try:
            if cmd == "start":
                if engine is not None:
                    engine.stop()
                engine = Engine(msg.get("config") or {}, fake=args.fake)
                engine.start()
                emit({"type": "ready", **engine.info, "latency": engine.latency()})
            elif cmd == "params" and engine is not None and engine.chain is not None:
                engine.chain.apply(params_from(msg.get("params")))
                if "inputs" in (msg.get("params") or {}):
                    engine.set_inputs(msg["params"]["inputs"])
            elif cmd == "reference" and engine is not None and engine.chain is not None:
                midi = msg.get("midi")
                engine.chain.set_reference(None if midi is None else float(midi))
            elif cmd == "quit":
                break
        except Exception as exc:  # noqa: BLE001 - erro vira mensagem para a UI
            emit({"type": "error", "message": str(exc) or exc.__class__.__name__})
            if engine is not None:
                engine.stop()
                engine = None

    stop_status.set()
    if engine is not None:
        engine.stop()
    return 0


if __name__ == "__main__":
    sys.exit(main())


__all__ = ["Engine", "Ring", "input_gains", "main"]
