import shutil
import subprocess

import numpy as np
import pytest

from app.models import TrackMetadata
from app.services.cache import TrackCache
from app.services.lyrics import LrclibClient, LyricsService
from app.services.vocal_activity import (
    FRAME_MS,
    SAMPLE_RATE,
    VocalActivityService,
    activity_segments,
    estimate_offset,
)
from app.services.youtube import canonical_url

VID = "dQw4w9WgXcQ"


def synth(bursts: list[tuple[float, float]], total_s: float, noise: float = 0.002) -> np.ndarray:
    """Silêncio com ruído leve e "voz" (senoide modulada) nos intervalos dados (s)."""
    rng = np.random.default_rng(0)
    t = np.arange(int(total_s * SAMPLE_RATE)) / SAMPLE_RATE
    signal = rng.normal(0, noise, t.shape)
    for start, end in bursts:
        mask = (t >= start) & (t < end)
        signal[mask] += (
            0.3 * np.sin(2 * np.pi * 220 * t[mask]) * (1 + 0.3 * np.sin(2 * np.pi * 5 * t[mask]))
        )
    return signal.astype(np.float32)


def test_activity_segments_finds_bursts_and_merges_short_gaps():
    audio = synth([(2.0, 4.0), (4.15, 5.0), (8.0, 9.5)], total_s=12)
    segs = activity_segments(audio)
    assert len(segs) == 2  # o vão de 150 ms entre 4,0 e 4,15 s é unido
    (a0, b0), (a1, b1) = segs
    assert abs(a0 - 2000) <= FRAME_MS and abs(b0 - 5000) <= FRAME_MS
    assert abs(a1 - 8000) <= FRAME_MS and abs(b1 - 9500) <= FRAME_MS


def test_activity_segments_silence_returns_empty():
    assert activity_segments(np.zeros(SAMPLE_RATE * 3, dtype=np.float32)) == []
    assert activity_segments(np.zeros(10, dtype=np.float32)) == []


def test_estimate_offset_recovers_known_shift():
    # Voz real começa em 10 s, 14 s, 18 s...; o LRC diz 8,5 s, 12,5 s...
    # A letra está 1,5 s adiantada => offset correto é −1500 ms (atrasar).
    segments = [(10_000 + 4000 * i, 12_500 + 4000 * i) for i in range(8)]
    lrc = [8_500 + 4000 * i for i in range(8)]
    est = estimate_offset(lrc, segments)
    assert est is not None
    assert est.offset_ms == -1500
    assert est.confidence > 0.95


def test_estimate_offset_ignores_intro_adlib_and_extra_onsets():
    # Ad-lib antes da letra e uma frase extra no meio não podem enganar o alinhamento.
    segments = [(3_000, 3_600)] + [(20_000 + 3000 * i, 22_000 + 3000 * i) for i in range(10)]
    segments.insert(5, (31_200, 31_500))
    lrc = [21_000 + 3000 * i for i in range(10)]
    est = estimate_offset(lrc, segments)
    assert est is not None
    assert est.offset_ms == 1000


def test_live_version_with_long_intro_and_different_structure():
    """Caso real: "Boate Azul (Ao Vivo)". Voz entra aos 30 s; o LRC (versão de 5:40,
    o vídeo tem 3:19) começa em 14,25 s e diverge depois. Antes dava confiança 0,24."""
    segments = [
        (30000, 30660),
        (31800, 32780),
        (33600, 34840),
        (37320, 38240),
        (39200, 40700),
        (41000, 41460),
        (45040, 45780),
        (46740, 47520),
        (48520, 49160),
        (52420, 53440),
        (53980, 55280),
        (55860, 56900),
        (60060, 60920),
        (61500, 62000),
    ]
    lrc = [14250, 16200, 21780, 23430, 29460, 31200, 36970, 40290, 44510, 47970, 52000]
    lrc += [90_000 + 7000 * i for i in range(48)]  # resto da versão de estúdio, desalinhado
    est = estimate_offset(lrc, segments)
    assert est is not None
    assert -16000 <= est.offset_ms <= -15400
    assert est.confidence >= 0.7


def test_estimate_offset_returns_none_when_unreliable():
    assert estimate_offset([1000, 2000], [(1000, 2000)]) is None  # poucas linhas
    assert estimate_offset([1000, 5000, 9000], []) is None
    # Linhas que não batem com nada em nenhum deslocamento plausível.
    segments = [(500, 600)]
    assert estimate_offset([10_000, 47_000, 93_000, 150_000], segments) is None


requires_ffmpeg = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg ausente")


def write_wav(path, samples: np.ndarray) -> None:
    pcm = (np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes()
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-y",
            "-f",
            "s16le",
            "-ar",
            str(SAMPLE_RATE),
            "-ac",
            "1",
            "-i",
            "-",
            str(path),
        ],
        input=pcm,
        check=True,
    )


@requires_ffmpeg
async def test_lyrics_get_includes_auto_offset_from_source_minus_instrumental(tmp_path):
    """Faixa antiga (sem vocals.wav): a voz é estimada por original − instrumental."""
    cache = TrackCache(tmp_path)
    base = cache.ensure_dir(VID)
    starts = [6.0 + 3 * i for i in range(6)]
    instrumental = synth([], total_s=26, noise=0.01)
    vocals = synth([(s, s + 2) for s in starts], total_s=26, noise=0.0)
    write_wav(base / "instrumental.wav", instrumental)
    write_wav(base / "source.wav", instrumental + vocals)
    meta = TrackMetadata(video_id=VID, title="A - B", source_url=canonical_url(VID), duration_s=26)
    cache.save(meta)

    svc = LyricsService(cache, LrclibClient.__new__(LrclibClient), VocalActivityService(cache))
    # LRC 0,8 s antes da voz => a letra precisa atrasar: offset −800 ms.
    lrc = "\n".join(f"[00:{s - 0.8:05.2f}]linha {i}" for i, s in enumerate(starts))
    lyrics = await svc.save_manual(VID, lrc)

    assert lyrics.auto_offset_ms is not None
    assert abs(lyrics.auto_offset_ms - (-800)) <= 2 * FRAME_MS
    assert (base / "vocal_activity.json").is_file()
    # O offset automático não é gravado junto com a letra.
    assert "auto_offset_ms" not in (base / "lyrics.json").read_text(encoding="utf-8") or (
        '"auto_offset_ms": null' in (base / "lyrics.json").read_text(encoding="utf-8")
    )
