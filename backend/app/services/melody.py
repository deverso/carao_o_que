"""Melodia de referência para a pontuação: a altura (pitch) da voz original, quadro a quadro.

Vem da voz separada pelo Demucs (ou de original − instrumental nas faixas antigas). O pitch é
estimado pelo YIN (de Cheveigné e Kawahara, 2002), em numpy puro: diferença quadrática média
normalizada, primeiro mínimo abaixo do limiar e interpolação parabólica. Quadros sem voz
(baixa energia ou sem periodicidade) ficam como None. O resultado vai em notas MIDI
fracionárias (69 = Lá 440 Hz), guardado em `melody.json`.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable

import numpy as np

from app.models import Melody, TrackMetadata
from app.services.cache import TrackCache

log = logging.getLogger(__name__)

MELODY_FILE = "melody.json"
MELODY_VERSION = 1

SAMPLE_RATE = 16_000
HOP_MS = 20
WINDOW = 800  # 50 ms de integração
MIN_HZ = 70.0
MAX_HZ = 1000.0
YIN_THRESHOLD = 0.2
# Quadro mais de 35 dB abaixo das partes fortes da voz conta como silêncio.
RELATIVE_GATE_DB = 35.0
ABSOLUTE_GATE_DB = -55.0
MIN_RUN_MS = 80
CHUNK = 512


def _frames(samples: np.ndarray, hop: int, length: int) -> np.ndarray:
    count = max(0, 1 + (len(samples) - length) // hop) if len(samples) >= length else 0
    if count == 0:
        return np.zeros((0, length), dtype=np.float64)
    idx = np.arange(length)[None, :] + hop * np.arange(count)[:, None]
    return samples[idx].astype(np.float64)


def yin_pitch(
    samples: np.ndarray, sample_rate: int = SAMPLE_RATE, hop_ms: int = HOP_MS
) -> list[float | None]:
    """Pitch em Hz por quadro (None sem voz)."""
    hop = int(sample_rate * hop_ms / 1000)
    min_lag = int(sample_rate / MAX_HZ)
    max_lag = int(sample_rate / MIN_HZ) + 1
    length = WINDOW + max_lag
    frames = _frames(samples, hop, length)
    if len(frames) == 0:
        return []

    energy = np.sqrt(np.mean(frames[:, :WINDOW] ** 2, axis=1))
    db = 20 * np.log10(np.maximum(energy, 1e-9))
    gate = max(ABSOLUTE_GATE_DB, float(np.percentile(db, 95)) - RELATIVE_GATE_DB)

    n_fft = 1 << int(np.ceil(np.log2(length + WINDOW)))
    result: list[float | None] = []
    lags = np.arange(max_lag + 1)
    for start in range(0, len(frames), CHUNK):
        block = frames[start : start + CHUNK]
        head = np.zeros_like(block)
        head[:, :WINDOW] = block[:, :WINDOW]
        spec = np.conj(np.fft.rfft(head, n_fft)) * np.fft.rfft(block, n_fft)
        corr = np.fft.irfft(spec, n_fft)[:, : max_lag + 1]
        sq = np.concatenate([np.zeros((len(block), 1)), np.cumsum(block**2, axis=1)], axis=1)
        e0 = sq[:, WINDOW][:, None]
        e_tau = sq[:, lags + WINDOW] - sq[:, lags]
        diff = np.maximum(e0 + e_tau - 2 * corr, 0.0)
        diff[:, 0] = 0.0
        running = np.cumsum(diff[:, 1:], axis=1)
        cmnd = np.ones_like(diff)
        cmnd[:, 1:] = diff[:, 1:] * lags[1:] / np.maximum(running, 1e-12)

        for i, row in enumerate(cmnd):
            if db[start + i] < gate:
                result.append(None)
                continue
            window = row[min_lag : max_lag + 1]
            below = np.nonzero(window < YIN_THRESHOLD)[0]
            if len(below) == 0:
                result.append(None)
                continue
            tau = int(below[0]) + min_lag
            while tau + 1 <= max_lag and row[tau + 1] < row[tau]:
                tau += 1
            shift = 0.0
            if min_lag < tau < max_lag:
                a, b, c = row[tau - 1], row[tau], row[tau + 1]
                denom = a - 2 * b + c
                if abs(denom) > 1e-12:
                    shift = 0.5 * (a - c) / denom
            result.append(sample_rate / (tau + shift))
    return result


def hz_to_midi(hz: float) -> float:
    return 69.0 + 12.0 * float(np.log2(hz / 440.0))


def clean_notes(notes: list[float | None], hop_ms: int = HOP_MS) -> list[float | None]:
    """Mediana de 5 quadros nos trechos com voz e remoção de trechos curtos demais."""
    out = list(notes)
    for i, note in enumerate(notes):
        if note is None:
            continue
        near = [n for n in notes[max(0, i - 2) : i + 3] if n is not None]
        out[i] = float(np.median(near))
    min_run = max(1, MIN_RUN_MS // hop_ms)
    i = 0
    while i < len(out):
        if out[i] is None:
            i += 1
            continue
        j = i
        while j < len(out) and out[j] is not None:
            j += 1
        if j - i < min_run:
            out[i:j] = [None] * (j - i)
        i = j
    return [round(n, 2) if n is not None else None for n in out]


def extract_melody(samples: np.ndarray, sample_rate: int = SAMPLE_RATE) -> Melody:
    pitches = yin_pitch(samples, sample_rate)
    notes = [hz_to_midi(p) if p is not None else None for p in pitches]
    return Melody(hop_ms=HOP_MS, notes=clean_notes(notes))


class MelodyService:
    def __init__(self, cache: TrackCache, vocals: Callable[[str], np.ndarray | None]) -> None:
        self.cache = cache
        self.vocals = vocals

    def cached(self, video_id: str) -> Melody | None:
        data = self.cache.read_json(video_id, MELODY_FILE)
        if not isinstance(data, dict) or data.get("version") != MELODY_VERSION:
            return None
        return Melody.model_validate(data["melody"])

    def compute(self, video_id: str) -> Melody | None:
        """Extrai e guarda. None se a faixa não tiver voz separada (ex.: vídeo de karaokê)."""
        if not self.cache.is_ready(video_id):
            return None
        try:
            samples = self.vocals(video_id)
        except Exception as exc:  # noqa: BLE001 - sem melodia a música só não pontua
            log.warning("%s: não foi possível ler a voz para a melodia: %s", video_id, exc)
            return None
        if samples is None:
            return None
        melody = extract_melody(samples)
        self.cache.write_json(
            video_id,
            MELODY_FILE,
            {"version": MELODY_VERSION, "melody": melody.model_dump(mode="json")},
        )
        voiced = sum(n is not None for n in melody.notes)
        log.info("%s: melodia extraída (%d quadros com voz)", video_id, voiced)
        return melody

    async def get(self, video_id: str) -> Melody | None:
        return self.cached(video_id) or await asyncio.to_thread(self.compute, video_id)

    async def on_ready(self, video_id: str, meta: TrackMetadata) -> None:
        if meta.kind == "video":
            return
        await asyncio.to_thread(self.compute, video_id)
