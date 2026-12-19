import httpx
import pytest

from app.config import Settings
from app.models import LyricsSource, TrackMetadata
from app.services.cache import TrackCache
from app.services.lyrics import LrclibClient, LyricsService, guess_artist_title
from app.services.youtube import canonical_url

VID = "dQw4w9WgXcQ"


def meta(**kw) -> TrackMetadata:
    base = dict(video_id=VID, title="x", source_url=canonical_url(VID), duration_s=212.0)
    base.update(kw)
    return TrackMetadata(**base)


@pytest.mark.parametrize(
    ("m", "expected"),
    [
        (
            meta(title="Rick Astley - Never Gonna Give You Up (Official Video)"),
            ("Rick Astley", "Never Gonna Give You Up"),
        ),
        (meta(title="Anitta – Envolver [Official Music Video]"), ("Anitta", "Envolver")),
        (meta(title="Song Name ft. Someone", channel="Artist - Topic"), ("Artist", "Song Name")),
        (
            meta(title="ignored", artist="Queen, David Bowie", track="Under Pressure"),
            ("Queen", "Under Pressure"),
        ),
    ],
)
def test_guess_artist_title(m, expected):
    assert guess_artist_title(m) == expected


def make_service(tmp_path, handler):
    settings = Settings(cache_dir=tmp_path, lrclib_base_url="https://lrclib.test")
    client = LrclibClient(settings, transport=httpx.MockTransport(handler))
    return LyricsService(TrackCache(tmp_path), client)


async def test_lrclib_get_hit_is_parsed_and_cached(tmp_path):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        assert request.url.path == "/api/get"
        assert request.url.params["artist_name"] == "Rick Astley"
        assert request.url.params["duration"] == "212"
        assert "cara_o_que" in request.headers["user-agent"]
        return httpx.Response(200, json={"syncedLyrics": "[00:18.00]We're no strangers"})

    svc = make_service(tmp_path, handler)
    m = meta(title="Rick Astley - Never Gonna Give You Up")
    lyrics = await svc.get(VID, m)
    assert lyrics.source == LyricsSource.lrclib
    assert lyrics.synced
    assert lyrics.lines[0].time_ms == 18000

    again = await svc.get(VID, m)
    assert again == lyrics
    assert len(calls) == 1  # segunda chamada veio do cache


async def test_lrclib_falls_back_to_search_and_prefers_synced_close_duration(tmp_path):
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/get":
            return httpx.Response(404, json={})
        return httpx.Response(
            200,
            json=[
                {"duration": 300, "syncedLyrics": "[00:01.00]longe", "plainLyrics": "longe"},
                {"duration": 213, "syncedLyrics": None, "plainLyrics": "plain"},
                {"duration": 210, "syncedLyrics": "[00:01.00]certo", "plainLyrics": "certo"},
            ],
        )

    lyrics = await make_service(tmp_path, handler).get(VID, meta(title="A - B"))
    assert lyrics.lines[0].text == "certo"


async def test_no_match_returns_empty(tmp_path):
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/get":
            return httpx.Response(404, json={})
        return httpx.Response(200, json=[])

    lyrics = await make_service(tmp_path, handler).get(VID, meta(title="A - B"))
    assert lyrics.source == LyricsSource.none
    assert lyrics.lines == []


async def test_network_error_returns_empty_without_caching(tmp_path):
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("offline")

    svc = make_service(tmp_path, handler)
    lyrics = await svc.get(VID, meta(title="A - B"))
    assert lyrics.source == LyricsSource.none
    assert svc.cache.read_json(VID, "lyrics.json") is None


async def test_manual_override_wins_over_lrclib(tmp_path):
    def handler(request: httpx.Request) -> httpx.Response:
        raise AssertionError("não deveria consultar o LRCLIB")

    svc = make_service(tmp_path, handler)
    saved = await svc.save_manual(VID, "Linha 1\nLinha 2")
    assert saved.source == LyricsSource.manual
    assert not saved.synced
    got = await svc.get(VID, meta(title="A - B"), refresh=True)
    assert got == saved
