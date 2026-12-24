"""Retorno de voz nativo pela API, com o processo de áudio em modo simulado (seno 220 Hz)."""

from __future__ import annotations

import threading
import time
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.models import Melody, PlaybackReport, PlaybackState, VoiceParams, VoiceStart
from app.services.container import build_services
from app.services.voice import VoiceService, engine_params


@pytest.fixture
def voice_client(settings: Settings, downloader, separator) -> Iterator[TestClient]:
    settings.voice_fake = True
    services = build_services(settings, downloader=downloader, separator=separator)
    with TestClient(create_app(settings, services)) as test_client:
        yield test_client
    services.voice.stop()


def wait_for(client: TestClient, check, timeout: float = 5.0) -> dict:
    deadline = time.monotonic() + timeout
    while True:
        body = client.get("/api/voice").json()
        if check(body) or time.monotonic() > deadline:
            return body
        time.sleep(0.05)


def test_devices_in_fake_mode(voice_client: TestClient) -> None:
    body = voice_client.get("/api/voice/devices").json()
    assert body["available"] is True
    assert {d["name"] for d in body["devices"]} == {"Mic simulado", "Fone simulado"}


def test_start_reports_note_level_and_latency_then_stops(voice_client: TestClient) -> None:
    assert voice_client.get("/api/voice").json()["state"] == "off"

    started = voice_client.post("/api/voice", json={"block_size": 128}).json()
    assert started["state"] == "running"
    assert started["mode"] == "simulado"
    latency = started["latency"]
    assert latency["block_ms"] == pytest.approx(2.7, abs=0.1)
    assert latency["total_ms"] == pytest.approx(
        sum(latency[k] for k in ("input_ms", "block_ms", "buffer_ms", "tune_ms", "output_ms")),
        abs=0.2,
    )

    # Seno de 220 Hz = Lá 3 = MIDI 57: a nota antes da afinação vai para a pontuação.
    body = wait_for(voice_client, lambda b: b["note"] is not None)
    assert body["note"] == pytest.approx(57, abs=0.1)
    assert body["level_db"] is not None

    # Efeitos mudam sem religar.
    changed = voice_client.put("/api/voice/params", json={"preset": "stage", "tune": False})
    assert changed.json()["state"] == "running"

    stopped = voice_client.delete("/api/voice").json()
    assert stopped["state"] == "off"


def test_each_input_has_its_own_meter_and_switch(voice_client: TestClient) -> None:
    started = voice_client.post("/api/voice", json={}).json()
    assert started["input_channels"] == 2

    # Simulado: seno na entrada 1, silêncio na entrada 2.
    body = wait_for(voice_client, lambda b: len(b["input_levels_db"]) == 2)
    mic1, mic2 = body["input_levels_db"]
    assert mic1 > -30 and mic2 == -100

    # Desligar o Mic 1 tira o seno da voz (o medidor da entrada continua mostrando o sinal).
    off = {"inputs": [{"on": False, "gain_db": 0}, {"on": True, "gain_db": 0}]}
    assert voice_client.put("/api/voice/params", json=off).status_code == 200
    body = wait_for(voice_client, lambda b: b["note"] is None and b["level_db"] < -90)
    assert body["input_levels_db"][0] > -30
    voice_client.delete("/api/voice")


def test_invalid_params_are_rejected(voice_client: TestClient) -> None:
    assert voice_client.put("/api/voice/params", json={"preset": "nope"}).status_code == 422
    assert voice_client.post("/api/voice", json={"block_size": 7}).status_code == 422
    too_loud = {"inputs": [{"on": True, "gain_db": 40}]}
    assert voice_client.put("/api/voice/params", json=too_loud).status_code == 422
    three = {"inputs": [{"on": True, "gain_db": 0}] * 3}
    assert voice_client.put("/api/voice/params", json=three).status_code == 422


def test_engine_params_follow_browser_presets() -> None:
    params = engine_params(VoiceParams(preset="stage", tune_strength=0.6, auto_target_db=-20))
    assert params["reverb"] == 0.38 and params["echo_delay"] == 0.28
    assert params["tune_strength"] == 0.6
    assert params["auto_target_db"] == -20


def test_reference_comes_from_playback_position() -> None:
    state = PlaybackState(video_id="abc", position_s=0.0, playing=True, live=True)
    melody = Melody(hop_ms=20, notes=[None, 60.0, 62.5, None])
    reads: list[str] = []

    def load(video_id: str) -> Melody:
        reads.append(video_id)
        return melody

    service = VoiceService(lambda: state, load, fake=True)
    assert service.reference_now() is None  # quadro 0 sem voz
    state = PlaybackState(video_id="abc", position_s=0.041, playing=True, live=True)
    assert service.reference_now() == 62.5
    state = PlaybackState(video_id="abc", position_s=9.0, playing=True, live=True)
    assert service.reference_now() is None  # depois do fim
    state = PlaybackState(video_id="abc", position_s=0.02, playing=False, live=True)
    assert service.reference_now() is None  # pausado
    assert reads == ["abc"]  # melodia lida do disco uma vez só


def test_status_carries_reference_while_running(voice_client: TestClient) -> None:
    voice_client.put(
        "/api/playback", json=PlaybackReport(video_id="x", position_s=1, playing=True).model_dump()
    )
    voice_client.post("/api/voice", json={})
    body = wait_for(voice_client, lambda b: b["state"] == "running")
    assert body["reference"] is None  # música sem melodia: afinação usa o semitom
    voice_client.delete("/api/voice")


def test_stops_when_page_stops_polling(voice_client: TestClient) -> None:
    services = voice_client.app.state.services
    services.voice.abandoned_after_s = 0.3
    voice_client.post("/api/voice", json={})
    time.sleep(1.0)  # ninguém lê o estado: aba fechada
    assert services.voice.status().state == "off"


def test_concurrent_starts_leave_a_single_engine(monkeypatch: pytest.MonkeyPatch) -> None:
    import subprocess as sp

    import app.services.voice as voice_module

    spawned: list[sp.Popen[str]] = []
    real_popen = sp.Popen

    def recording_popen(*args: Any, **kwargs: Any) -> sp.Popen[str]:
        proc = real_popen(*args, **kwargs)
        spawned.append(proc)
        return proc

    monkeypatch.setattr(voice_module.subprocess, "Popen", recording_popen)
    service = VoiceService(lambda: PlaybackState(), lambda _id: None, fake=True)
    threads = [threading.Thread(target=service.start, args=(VoiceStart(),)) for _ in range(3)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=20)
    try:
        assert service.status().state == "running"
        alive = [p for p in spawned if p.poll() is None]
        assert len(spawned) == 3 and len(alive) == 1  # os anteriores foram fechados
    finally:
        service.stop()
    assert all(p.poll() is not None for p in spawned)
