"""Detecção de trechos com voz e estimativa automática do offset da letra.

A voz vem de `vocals.wav` (gerado pelo Demucs) ou, nas faixas processadas antes
dele ser guardado, de `source.* − instrumental.wav` (o Demucs é quase aditivo,
então a diferença é uma boa aproximação da voz).
"""

from __future__ import annotations

import bisect
import logging
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from app.services.cache import INSTRUMENTAL, VOCALS, TrackCache

log = logging.getLogger(__name__)

SAMPLE_RATE = 16_000
FRAME_MS = 20
ACTIVITY_FILE = "vocal_activity.json"
# Versão do algoritmo: mudar invalida o cache em disco.
ACTIVITY_VERSION = 1

Segment = tuple[int, int]  # (início_ms, fim_ms)


def decode_mono(path: Path, sample_rate: int = SAMPLE_RATE) -> np.ndarray:
    """Decodifica qualquer áudio para mono float32 via ffmpeg."""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg não encontrado no PATH")
    proc = subprocess.run(
        [
            ffmpeg,
            "-v",
            "error",
            "-i",
            str(path),
            "-ac",
            "1",
            "-ar",
            str(sample_rate),
            "-f",
            "s16le",
            "-",
        ],
        capture_output=True,
        check=False,
        timeout=300,
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"ffmpeg falhou ao ler {path.name}: {proc.stderr.decode(errors='replace')}"
        )
    return np.frombuffer(proc.stdout, dtype="<i2").astype(np.float32) / 32768.0


def activity_segments(
    samples: np.ndarray,
    sample_rate: int = SAMPLE_RATE,
    frame_ms: int = FRAME_MS,
    min_gap_ms: int = 300,
    min_len_ms: int = 200,
) -> list[Segment]:
    """Trechos em que há voz, por energia (RMS) com limiar adaptativo."""
    frame = int(sample_rate * frame_ms / 1000)
    count = len(samples) // frame
    if count == 0:
        return []
    frames = samples[: count * frame].reshape(count, frame)
    rms = np.sqrt(np.mean(frames.astype(np.float64) ** 2, axis=1))
    db = 20 * np.log10(np.maximum(rms, 1e-9))

    peak = float(np.percentile(db, 99))
    floor = float(np.percentile(db, 10))
    if peak < -60:  # faixa praticamente muda
        return []
    threshold = max(floor + 15, peak - 30, -55.0)
    active = db > threshold

    segments: list[list[int]] = []
    start: int | None = None
    for i, on in enumerate(active):
        if on and start is None:
            start = i
        elif not on and start is not None:
            segments.append([start * frame_ms, i * frame_ms])
            start = None
    if start is not None:
        segments.append([start * frame_ms, count * frame_ms])

    merged: list[list[int]] = []
    for seg in segments:
        if merged and seg[0] - merged[-1][1] < min_gap_ms:
            merged[-1][1] = seg[1]
        else:
            merged.append(seg)
    return [(a, b) for a, b in merged if b - a >= min_len_ms]


@dataclass
class OffsetEstimate:
    offset_ms: int
    confidence: float  # fração (0–1) das linhas que caem num começo de voz


def estimate_offset(
    line_times_ms: list[int],
    segments: list[Segment],
    max_shift_ms: int = 20_000,
    step_ms: int = FRAME_MS,
    tolerance_ms: int = 400,
    min_lines: int = 3,
    min_confidence: float = 0.3,
    anchor_lines: int = 10,
) -> OffsetEstimate | None:
    """Offset (convenção do player: positivo adianta a letra) que melhor alinha
    os inícios de linha do LRC com os inícios de trechos de voz.

    Para cada deslocamento d, a linha com tempo t "deveria" começar em t − d no
    áudio; a pontuação soma quão perto cada uma cai de um início de voz.
    """
    # Só as primeiras linhas: o que mais importa é acertar a entrada da voz, e
    # letras do LRCLIB muitas vezes são de outra versão (estúdio x ao vivo), que
    # bate no começo mas deriva ou muda de estrutura depois.
    times = sorted(t for t in line_times_ms if t is not None)[:anchor_lines]
    onsets = [start for start, _ in segments]
    if len(times) < min_lines or not onsets:
        return None

    best: tuple[float, int] = (-1.0, 0)
    for d in range(-max_shift_ms, max_shift_ms + 1, step_ms):
        score = 0.0
        for t in times:
            actual = t - d
            i = bisect.bisect_left(onsets, actual)
            dist = min(
                abs(onsets[i] - actual) if i < len(onsets) else tolerance_ms,
                abs(onsets[i - 1] - actual) if i > 0 else tolerance_ms,
            )
            if dist < tolerance_ms:
                score += 1 - dist / tolerance_ms
        # Empate: prefere o deslocamento menor.
        if score > best[0] + 1e-9 or (abs(score - best[0]) <= 1e-9 and abs(d) < abs(best[1])):
            best = (score, d)

    score, offset = best
    confidence = score / len(times)
    if confidence < min_confidence:
        log.info("sincronia automática: confiança baixa (%.2f), ignorando", confidence)
        return None
    return OffsetEstimate(offset_ms=offset, confidence=round(confidence, 3))


class VocalActivityService:
    def __init__(self, cache: TrackCache) -> None:
        self.cache = cache

    def _vocals(self, video_id: str) -> np.ndarray | None:
        base = self.cache.dir_for(video_id)
        vocals = base / VOCALS
        if vocals.is_file():
            return decode_mono(vocals)
        instrumental = base / INSTRUMENTAL
        sources = [p for p in base.glob("source.*") if p.suffix not in {".part", ".ytdl"}]
        if not instrumental.is_file() or not sources:
            return None
        log.info("%s: sem vocals.wav, estimando voz por original − instrumental", video_id)
        original = decode_mono(sources[0])
        inst = decode_mono(instrumental)
        n = min(len(original), len(inst))
        return original[:n] - inst[:n]

    def segments(self, video_id: str) -> list[Segment] | None:
        """Trechos com voz, calculados uma vez e guardados no cache da faixa."""
        cached = self.cache.read_json(video_id, ACTIVITY_FILE)
        if isinstance(cached, dict) and cached.get("version") == ACTIVITY_VERSION:
            return [tuple(s) for s in cached["segments"]]  # type: ignore[misc]
        try:
            vocals = self._vocals(video_id)
        except Exception as exc:  # noqa: BLE001 - sincronia automática é opcional
            log.warning("%s: não foi possível analisar a voz: %s", video_id, exc)
            return None
        if vocals is None:
            return None
        segs = activity_segments(vocals)
        self.cache.write_json(
            video_id,
            ACTIVITY_FILE,
            {"version": ACTIVITY_VERSION, "frame_ms": FRAME_MS, "segments": segs},
        )
        log.info("%s: %d trechos de voz detectados", video_id, len(segs))
        return segs

    def estimate(self, video_id: str, line_times_ms: list[int]) -> OffsetEstimate | None:
        segs = self.segments(video_id)
        if not segs:
            return None
        return estimate_offset(line_times_ms, segs)
