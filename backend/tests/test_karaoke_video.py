"""Vídeos que já são karaokê: baixa o vídeo e toca como está."""

import time

import pytest

from app.models import TrackMetadata
from app.services.karaoke import looks_like_karaoke
from tests.conftest import URL, VIDEO_ID


def meta(title: str) -> TrackMetadata:
    return TrackMetadata(video_id=VIDEO_ID, title=title, source_url="")


@pytest.mark.parametrize(
    "title",
    [
        "Evidências - Chitãozinho & Xororó (Karaokê)",
        "Boate Azul KARAOKE versão",
        "Videokê - Fio de Cabelo",
        "Never Gonna Give You Up (Playback)",
        "Song Title - Instrumental com letra",
        "Bohemian Rhapsody | Sing Along",
        "Lemon (Off Vocal)",
    ],
)
def test_detects_karaoke_titles(title):
    assert looks_like_karaoke(meta(title))


@pytest.mark.parametrize(
    "title",
    [
        "Rick Astley - Never Gonna Give You Up (Official Video)",
        "Evidências (Instrumental)",  # só a música, sem letra na tela
    ],
)
def test_ignores_regular_titles(title):
    assert not looks_like_karaoke(meta(title))


def _wait_ready(client, video_id=VIDEO_ID):
    for _ in range(300):
        items = {i["video_id"]: i for i in client.get("/api/queue").json()["items"]}
        track = items[video_id]["track"]
        if track and track["status"] in {"ready", "error"}:
            return track
        time.sleep(0.01)
    raise AssertionError("job não terminou")


def test_karaoke_video_is_downloaded_and_played_as_is(client, downloader, separator):
    downloader.title = "Never Gonna Give You Up (Karaokê)"
    client.post("/api/queue", json={"url": URL})
    track = _wait_ready(client)
    assert track["status"] == "ready"
    assert track["metadata"]["kind"] == "video"
    assert track["video_url"] == f"/api/tracks/{VIDEO_ID}/video"
    assert track["audio_url"] is None
    assert downloader.video_calls == 1
    assert downloader.download_calls == 0
    assert client.get(track["video_url"]).content == b"fake-video"


def test_manual_correction_switches_between_video_and_separation(client, downloader):
    client.post("/api/queue", json={"url": URL})
    assert _wait_ready(client)["metadata"]["kind"] == "separate"

    # Era karaokê e a detecção não pegou: toca o vídeo.
    assert client.post(f"/api/queue/{VIDEO_ID}/kind", json={"kind": "video"}).status_code == 200
    track = _wait_ready(client)
    assert track["metadata"]["kind"] == "video"
    assert track["video_url"]

    # E volta a separar a voz.
    client.post(f"/api/queue/{VIDEO_ID}/kind", json={"kind": "separate"})
    track = _wait_ready(client)
    assert track["metadata"]["kind"] == "separate"
    assert track["audio_url"]
    assert client.post(f"/api/queue/{VIDEO_ID}/kind", json={"kind": "x"}).status_code == 422
