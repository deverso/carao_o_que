from __future__ import annotations

import numpy as np
import pytest

from app.models import TrackMetadata
from app.services.cache import INSTRUMENTAL, VIDEO, TrackCache
from app.services.melody import MelodyService, clean_notes, extract_melody, hz_to_midi, yin_pitch
from tests.conftest import VIDEO_ID

SR = 16_000


def tone(hz: float, seconds: float, amp: float = 0.3) -> np.ndarray:
    t = np.arange(int(SR * seconds)) / SR
    # Com harmônico, como uma voz: o YIN não pode cair na oitava de cima.
    return (amp * np.sin(2 * np.pi * hz * t) + amp / 3 * np.sin(4 * np.pi * hz * t)).astype(
        np.float32
    )


def test_yin_finds_pitch_and_silence() -> None:
    samples = np.concatenate([tone(220, 1), np.zeros(SR, dtype=np.float32), tone(330, 1)])
    pitches = yin_pitch(samples)
    assert hz_to_midi(pitches[10]) == pytest.approx(57, abs=0.1)  # Lá 220
    assert pitches[70] is None  # silêncio
    assert hz_to_midi(pitches[110]) == pytest.approx(64.02, abs=0.1)  # Mi 330


def test_clean_notes_drops_blips_and_smooths() -> None:
    notes = [None, 60.0, None, None, 62.0, 62.1, 74.0, 62.0, 62.2, None]
    cleaned = clean_notes(notes)
    assert cleaned[1] is None  # quadro solto (20 ms) some
    assert cleaned[6] == pytest.approx(62.1, abs=0.15)  # salto de oitava isolado é suavizado


def test_extract_melody_format() -> None:
    melody = extract_melody(tone(440, 0.5))
    assert melody.hop_ms == 20
    voiced = [n for n in melody.notes if n is not None]
    assert voiced and all(abs(n - 69) < 0.2 for n in voiced)


def _ready(cache: TrackCache, name: str, kind: str = "separate") -> None:
    (cache.ensure_dir(VIDEO_ID) / name).write_bytes(b"x")
    cache.save(TrackMetadata(video_id=VIDEO_ID, title="t", source_url="u", kind=kind))


def test_service_caches_and_skips_tracks_without_voice(tmp_path) -> None:
    cache = TrackCache(tmp_path)
    calls = []

    def vocals(video_id: str):
        calls.append(video_id)
        return tone(220, 0.5)

    service = MelodyService(cache, vocals)
    assert service.compute(VIDEO_ID) is None  # ainda não está pronta
    _ready(cache, INSTRUMENTAL)
    first = service.compute(VIDEO_ID)
    assert first is not None
    assert MelodyService(cache, lambda v: pytest.fail("extraiu de novo")).cached(VIDEO_ID) == first


def test_api_melody_404_for_karaoke_video(client, services) -> None:
    services.melody.vocals = lambda v: None
    _ready(services.cache, VIDEO, kind="video")
    assert client.get(f"/api/tracks/{VIDEO_ID}/melody").status_code == 404


def test_api_melody_on_first_play(client, services) -> None:
    services.melody.vocals = lambda v: tone(220, 0.5)
    _ready(services.cache, INSTRUMENTAL)
    body = client.get(f"/api/tracks/{VIDEO_ID}/melody").json()
    assert body["hop_ms"] == 20
    assert any(n is not None for n in body["notes"])
