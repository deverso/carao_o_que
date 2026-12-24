from __future__ import annotations

import math
import shutil
import wave
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.models import TrackMetadata
from app.services.cache import INSTRUMENTAL, VOCALS, TrackCache
from app.services.loudness import (
    DEFAULT_VOICE_RATIO_DB,
    TARGET_LUFS,
    VIDEO_MAX_BOOST_DB,
    LoudnessService,
    Measurement,
    ffmpeg_measure,
    parse_loudnorm,
    playback_gain,
)
from tests.conftest import VIDEO_ID


def _ready(cache: TrackCache, video_id: str, files: dict[str, Measurement]) -> None:
    base = cache.ensure_dir(video_id)
    for name in files:
        (base / name).write_bytes(b"x")
    kind = "video" if "video.mp4" in files else "separate"
    cache.save(TrackMetadata(video_id=video_id, title="t", source_url="u", kind=kind))


def _fake(files: dict[str, Measurement]):
    return lambda path: files[path.name]


def test_parse_loudnorm_reads_the_json_block() -> None:
    stderr = (
        "lixo\n[Parsed_loudnorm_0 @ 0x1]\n"
        '{\n "input_i" : "-9.52",\n "input_tp" : "-0.10",\n "input_lra" : "5.0"\n}\n'
    )
    assert parse_loudnorm(stderr) == Measurement(-9.52, -0.10)
    assert math.isinf(parse_loudnorm('{"input_i" : "-inf", "input_tp" : "-inf"}').lufs)


def test_gain_reaches_target_but_respects_peak_and_limits() -> None:
    assert playback_gain(Measurement(-10.0, -6.0)) == pytest.approx(TARGET_LUFS + 10)  # -6 dB
    # Faixa baixa com pico folgado sobe até o alvo.
    assert playback_gain(Measurement(-20.0, -12.0)) == pytest.approx(4.0)
    # Pico alto impede o reforço completo: para em -1 dBTP.
    assert playback_gain(Measurement(-20.0, -3.0)) == pytest.approx(2.0)
    assert playback_gain(Measurement(-40.0, -30.0), VIDEO_MAX_BOOST_DB) == VIDEO_MAX_BOOST_DB
    assert playback_gain(Measurement(-math.inf, -math.inf)) == 0.0


def test_separated_track_uses_original_voice_ratio(tmp_path: Path) -> None:
    cache = TrackCache(tmp_path)
    files = {INSTRUMENTAL: Measurement(-10.0, -1.0), VOCALS: Measurement(-13.0, -4.0)}
    _ready(cache, VIDEO_ID, files)
    result = LoudnessService(cache, _fake(files)).compute(VIDEO_ID)
    assert result is not None
    assert result.gain_db == -6.0
    assert result.voice_ratio_db == -3.0
    assert result.ratio_source == "original"
    assert result.voice_target_lufs == -19.0  # instrumental a -16 e voz 3 dB abaixo
    # Fica guardado: a segunda leitura não mede de novo.
    assert LoudnessService(cache, lambda p: pytest.fail("mediu de novo")).cached(VIDEO_ID) == result


def test_karaoke_video_uses_average_ratio_and_limited_boost(tmp_path: Path) -> None:
    cache = TrackCache(tmp_path)
    for vid, ratio in (("aaaaaaaaaaa", -2.0), ("bbbbbbbbbbb", -4.0)):
        files = {INSTRUMENTAL: Measurement(-14.0, -3.0), VOCALS: Measurement(-14.0 + ratio, -6.0)}
        _ready(cache, vid, files)
        LoudnessService(cache, _fake(files)).compute(vid)

    files = {"video.mp4": Measurement(-30.0, -20.0)}
    _ready(cache, VIDEO_ID, files)
    result = LoudnessService(cache, _fake(files)).compute(VIDEO_ID)
    assert result is not None
    assert result.source == "video"
    assert result.gain_db == VIDEO_MAX_BOOST_DB
    assert result.ratio_source == "average"
    assert result.voice_ratio_db == -3.0
    assert result.voice_target_lufs == -30.0 + 6.0 - 3.0


def test_default_ratio_when_nothing_to_compare(tmp_path: Path) -> None:
    cache = TrackCache(tmp_path)
    files = {"video.mp4": Measurement(-14.0, -2.0)}
    _ready(cache, VIDEO_ID, files)
    result = LoudnessService(cache, _fake(files)).compute(VIDEO_ID)
    assert result is not None
    assert (result.voice_ratio_db, result.ratio_source) == (DEFAULT_VOICE_RATIO_DB, "default")


def test_measure_failure_returns_none(tmp_path: Path) -> None:
    cache = TrackCache(tmp_path)
    _ready(cache, VIDEO_ID, {INSTRUMENTAL: Measurement(0, 0)})

    def broken(path: Path) -> Measurement:
        raise RuntimeError("ffmpeg quebrou")

    assert LoudnessService(cache, broken).compute(VIDEO_ID) is None


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="precisa do ffmpeg")
def test_ffmpeg_measures_a_real_file(tmp_path: Path) -> None:
    rate = 44_100
    t = np.arange(rate * 4) / rate
    samples = (0.5 * np.sin(2 * np.pi * 1000 * t) * 32767).astype("<i2")  # seno a -6 dBFS
    path = tmp_path / "tone.wav"
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(samples.tobytes())
    m = ffmpeg_measure(path)
    assert m.lufs == pytest.approx(-9.0, abs=1.0)  # mono a -6 dBFS ≈ -9 LUFS
    assert m.true_peak == pytest.approx(-6.0, abs=0.5)


def test_api_measures_on_first_play(client: TestClient, services, tmp_path: Path) -> None:
    files = {INSTRUMENTAL: Measurement(-12.0, -3.0)}
    services.loudness.measure = _fake(files)
    assert client.get(f"/api/tracks/{VIDEO_ID}/loudness").status_code == 404
    _ready(services.cache, VIDEO_ID, files)
    body = client.get(f"/api/tracks/{VIDEO_ID}/loudness").json()
    assert body["gain_db"] == -4.0
    assert body["ratio_source"] == "default"
