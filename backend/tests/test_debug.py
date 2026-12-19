"""DEBUG TEMPORÁRIO: remover junto com app/api/debug.py."""

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.services.container import build_services
from app.services.lyrics import LrclibClient
from tests.conftest import URL, VIDEO_ID, FakeDownloader, FakeSeparator

RECORDS = {
    1: {
        "id": 1,
        "trackName": "Pout-pourri: Boate Azul / Outra",
        "artistName": "Rick Astley",
        "albumName": "Ao Vivo",
        "duration": 340,
        "syncedLyrics": "[00:14.25]Pout-pourri",
        "plainLyrics": "Pout-pourri",
    },
    2: {
        "id": 2,
        "trackName": "Never Gonna Give You Up",
        "artistName": "Rick Astley",
        "albumName": "Whenever",
        "duration": 213,
        "syncedLyrics": "[00:18.00]Certa\n[00:20.00]Segunda",
        "plainLyrics": "Certa\nSegunda",
    },
}


def handler(request: httpx.Request) -> httpx.Response:
    path = request.url.path
    if path == "/api/get":
        return httpx.Response(404, json={})
    if path.startswith("/api/get/"):
        record = RECORDS.get(int(path.rsplit("/", 1)[1]))
        return httpx.Response(200, json=record) if record else httpx.Response(404, json={})
    if path == "/api/search":
        return httpx.Response(200, json=[RECORDS[1], RECORDS[2]])
    return httpx.Response(500)


def test_debug_lists_used_and_candidates_and_switches(tmp_path):
    settings = Settings(
        cache_dir=tmp_path, lrclib_base_url="https://lrclib.test", word_alignment=False
    )
    services = build_services(
        settings,
        downloader=FakeDownloader(),
        separator=FakeSeparator(),
        lrclib=LrclibClient(settings, transport=httpx.MockTransport(handler)),
    )
    with TestClient(create_app(settings, services)) as client:
        client.post("/api/tracks/process", json={"url": URL})
        for _ in range(200):
            if client.get(f"/api/tracks/{VIDEO_ID}/status").json()["status"] == "ready":
                break

        body = client.get(f"/api/debug/tracks/{VIDEO_ID}/lyrics").json()
        assert body["query_artist"] == "Rick Astley"
        assert body["used"]["lrclib_id"] == 2  # duração 213 ≈ 212 do vídeo
        assert [c["lrclib_id"] for c in body["candidates"]] == [2, 1]
        assert body["candidates"][1]["preview"] == "Pout-pourri"

        switched = client.put(f"/api/debug/tracks/{VIDEO_ID}/lyrics/lrclib/1").json()
        assert switched["source_info"]["lrclib_id"] == 1
        assert switched["lines"][0]["text"] == "Pout-pourri"
        again = client.get(f"/api/tracks/{VIDEO_ID}/lyrics").json()
        assert again["source_info"]["lrclib_id"] == 1
        assert client.put(f"/api/debug/tracks/{VIDEO_ID}/lyrics/lrclib/99").status_code == 404
