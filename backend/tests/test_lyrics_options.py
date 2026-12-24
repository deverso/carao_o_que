import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.services.container import build_services
from app.services.lyrics import LrclibClient
from tests.conftest import URL, VIDEO_ID, FakeDownloader, FakeSeparator

# O vídeo de teste tem 212 s.
RECORDS = {
    1: {
        "id": 1,
        "trackName": "Pout-pourri",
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
        "duration": 214,
        "syncedLyrics": "[00:18.00]Certa\n[00:20.00]B",
        "plainLyrics": "Certa\nB",
    },
    3: {
        "id": 3,
        "trackName": "Never Gonna Give You Up",
        "artistName": "Rick Astley",
        "albumName": "Remaster",
        "duration": 211,
        "syncedLyrics": None,
        "plainLyrics": "Só texto",
    },
    4: {
        "id": 4,
        "trackName": "Never Gonna (Extended)",
        "artistName": "Rick Astley",
        "albumName": "Extended",
        "duration": 225,
        "syncedLyrics": "[00:01.00]Longa",
        "plainLyrics": "L",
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
        return httpx.Response(200, json=[RECORDS[1], RECORDS[4], RECORDS[3], RECORDS[2]])
    return httpx.Response(500)


def make_client(tmp_path):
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


def test_options_rank_and_mark_best_and_selected(tmp_path):
    with make_client(tmp_path) as client:
        client.post("/api/tracks/process", json={"url": URL})
        client.get(f"/api/tracks/{VIDEO_ID}/lyrics")  # escolha automática

        body = client.get(f"/api/tracks/{VIDEO_ID}/lyrics/options").json()
        opts = body["options"]
        assert body["video_duration_s"] == 212
        assert [o["lrclib_id"] for o in opts] == [2, 4, 1, 3]  # sincronizadas antes
        assert [o["best"] for o in opts] == [True, False, False, False]
        assert opts[0]["selected"] is True
        assert opts[0]["delta_s"] == 2
        assert opts[0]["preview"] == "Certa / B"


def test_choose_other_version(tmp_path):
    with make_client(tmp_path) as client:
        client.post("/api/tracks/process", json={"url": URL})
        chosen = client.put(f"/api/tracks/{VIDEO_ID}/lyrics/lrclib/4").json()
        assert chosen["source_info"]["lrclib_id"] == 4
        assert client.get(f"/api/tracks/{VIDEO_ID}/lyrics").json()["lines"][0]["text"] == "Longa"
        opts = client.get(f"/api/tracks/{VIDEO_ID}/lyrics/options").json()["options"]
        assert [o["lrclib_id"] for o in opts if o["selected"]] == [4]
        assert client.put(f"/api/tracks/{VIDEO_ID}/lyrics/lrclib/99").status_code == 404


def test_options_limited_to_best_keeping_the_one_in_use(tmp_path, monkeypatch):
    monkeypatch.setattr("app.services.lyrics.MAX_OPTIONS", 2)
    with make_client(tmp_path) as client:
        client.post("/api/tracks/process", json={"url": URL})
        url = f"/api/tracks/{VIDEO_ID}/lyrics/options"
        assert [o["lrclib_id"] for o in client.get(url).json()["options"]] == [2, 4]

        client.put(f"/api/tracks/{VIDEO_ID}/lyrics/lrclib/3")  # a pior, fora do limite
        opts = client.get(url).json()["options"]
        assert [o["lrclib_id"] for o in opts] == [2, 3]
        assert opts[1]["selected"] is True


def test_options_with_query_typed_by_person(tmp_path):
    seen: list[str] = []

    def recording(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/search":
            seen.append(request.url.params["q"])
        return handler(request)

    settings = Settings(
        cache_dir=tmp_path, lrclib_base_url="https://lrclib.test", word_alignment=False
    )
    services = build_services(
        settings,
        downloader=FakeDownloader(),
        separator=FakeSeparator(),
        lrclib=LrclibClient(settings, transport=httpx.MockTransport(recording)),
    )
    with TestClient(create_app(settings, services)) as client:
        client.post("/api/tracks/process", json={"url": URL})
        url = f"/api/tracks/{VIDEO_ID}/lyrics/options"
        body = client.get(url, params={"q": "  Rick Astley Never Gonna  "}).json()
        assert body["query"] == "Rick Astley Never Gonna"
        assert seen[-1] == "Rick Astley Never Gonna"
        assert len(body["options"]) == 4
        # Vazio volta a usar o título do vídeo.
        assert client.get(url, params={"q": " "}).json()["query"] != ""
        assert seen[-1] != " "
        assert client.get(url, params={"q": "x" * 201}).status_code == 422
