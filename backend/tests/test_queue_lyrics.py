"""A fila diz se cada música pronta tem letra (o PC pula as que não têm)."""

from __future__ import annotations

import time

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.services.container import build_services
from app.services.lyrics import LrclibClient
from tests.conftest import URL, VIDEO_ID, FakeDownloader, FakeSeparator

FOUND = {
    "id": 7,
    "trackName": "Never Gonna Give You Up",
    "artistName": "Rick Astley",
    "albumName": "Whenever",
    "duration": 212,
    "syncedLyrics": "[00:18.00]Never gonna",
    "plainLyrics": "Never gonna",
}


def make_client(tmp_path, has_lyrics: bool, calls: list[str] | None = None) -> TestClient:
    def handler(request: httpx.Request) -> httpx.Response:
        if calls is not None:
            calls.append(request.url.path)
        if request.url.path == "/api/get":
            return httpx.Response(200, json=FOUND) if has_lyrics else httpx.Response(404, json={})
        if request.url.path == "/api/search":
            return httpx.Response(200, json=[FOUND] if has_lyrics else [])
        return httpx.Response(404, json={})

    settings = Settings(
        cache_dir=tmp_path, lrclib_base_url="https://lrclib.test", word_alignment=False
    )
    services = build_services(
        settings,
        downloader=FakeDownloader(),
        separator=FakeSeparator(),
        lrclib=LrclibClient(settings, transport=httpx.MockTransport(handler)),
    )
    return TestClient(create_app(settings, services))


def _lyrics_status(client: TestClient, until: set[str]) -> str | None:
    status = None
    for _ in range(300):
        item = client.get("/api/queue").json()["items"][0]
        status = item["lyrics_status"]
        if status in until:
            return status
        time.sleep(0.01)
    return status


def test_queue_marks_track_without_lyrics_and_clears_after_manual(tmp_path):
    with make_client(tmp_path, has_lyrics=False) as client:
        item = client.post("/api/queue", json={"url": URL}).json()
        # Antes de ficar pronta, ainda não se sabe.
        if item["track"]["status"] != "ready":
            assert item["lyrics_status"] is None
        assert _lyrics_status(client, {"found", "missing"}) == "missing"

        # Alguém escreve a letra: a música volta a ser tocável.
        client.put(f"/api/tracks/{VIDEO_ID}/lyrics", json={"content": "Minha letra"})
        assert _lyrics_status(client, {"found"}) == "found"


def test_queue_marks_track_with_lyrics_found(tmp_path):
    calls: list[str] = []
    with make_client(tmp_path, has_lyrics=True, calls=calls) as client:
        client.post("/api/queue", json={"url": URL})
        assert _lyrics_status(client, {"found", "missing"}) == "found"
        # Busca uma vez só: as consultas seguintes leem o cache.
        searches = len(calls)
        client.get("/api/queue")
        client.get("/api/queue")
        assert len(calls) == searches


def test_karaoke_video_does_not_need_lyrics(tmp_path):
    with make_client(tmp_path, has_lyrics=False) as client:
        client.post("/api/queue", json={"url": URL})
        _lyrics_status(client, {"found", "missing"})
        client.post(f"/api/queue/{VIDEO_ID}/kind", json={"kind": "video"})
        assert _lyrics_status(client, {"not_needed"}) == "not_needed"
