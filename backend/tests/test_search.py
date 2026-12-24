from __future__ import annotations

import os

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.models import SearchResult, TrackMetadata
from app.services.container import build_services
from app.services.search import normalize, result_from_entry
from app.services.youtube import canonical_url
from tests.conftest import FakeDownloader, FakeSeparator

CACHED_ID = "aaaaaaaaaaa"
OTHER_CACHED_ID = "bbbbbbbbbbb"
YT_ID = "ccccccccccc"


class FakeSearcher:
    def __init__(self) -> None:
        self.calls: list[tuple[str, int]] = []
        self.fail = False
        self.results = [
            SearchResult(video_id=CACHED_ID, title="Evidências (ao vivo)", channel="X"),
            SearchResult(video_id=YT_ID, title="Evidências", channel="Chitãozinho"),
            SearchResult(video_id=OTHER_CACHED_ID, title="Evidencias karaoke", channel="Y"),
        ]

    def search(self, query: str, limit: int) -> list[SearchResult]:
        self.calls.append((query, limit))
        if self.fail:
            raise RuntimeError("HTTP Error 429")
        return self.results[:limit]


@pytest.fixture
def searcher() -> FakeSearcher:
    return FakeSearcher()


@pytest.fixture
def search_client(settings: Settings, searcher: FakeSearcher):
    services = build_services(
        settings, downloader=FakeDownloader(), separator=FakeSeparator(), searcher=searcher
    )

    def add(video_id: str, title: str, artist: str | None, mtime: float) -> None:
        services.cache.save(
            TrackMetadata(
                video_id=video_id,
                title=title,
                artist=artist,
                channel="Canal",
                duration_s=200,
                source_url=canonical_url(video_id),
            )
        )
        wav = services.cache.instrumental_path(video_id)
        wav.write_bytes(b"RIFF")
        os.utime(wav, (mtime, mtime))

    add(CACHED_ID, "Chitãozinho & Xororó - Evidências", "Chitãozinho & Xororó", 1000)
    add(OTHER_CACHED_ID, "Never Gonna Give You Up", "Rick Astley", 2000)
    # Pasta sem track.json (processamento pela metade) não aparece.
    services.cache.ensure_dir("ddddddddddd")
    with TestClient(create_app(settings, services)) as client:
        yield client


def test_normalize():
    assert normalize("  Evidências!  (Ao Vivo) ") == "evidencias ao vivo"


def test_cached_matches_come_first_without_duplicates(search_client, searcher):
    body = search_client.get("/api/search", params={"q": "evidencias"}).json()
    assert [r["video_id"] for r in body["cached"]] == [CACHED_ID]
    assert body["cached"][0]["cached"] is True
    assert body["cached"][0]["thumbnail_url"] == f"/api/tracks/{CACHED_ID}/cover"
    # O resultado do YouTube que já está no cache some da lista do YouTube...
    youtube = {r["video_id"]: r for r in body["youtube"]}
    assert CACHED_ID not in youtube
    # ...e o que está no cache com outro nome vem marcado.
    assert youtube[OTHER_CACHED_ID]["cached"] is True
    assert youtube[YT_ID]["cached"] is False
    assert body["youtube_error"] is None
    assert searcher.calls == [("evidencias", 8)]


def test_all_terms_must_match_accent_insensitive(search_client):
    body = search_client.get("/api/search", params={"q": "XORORO evidên"}).json()
    assert [r["video_id"] for r in body["cached"]] == [CACHED_ID]
    body = search_client.get("/api/search", params={"q": "xororo astley"}).json()
    assert body["cached"] == []


def test_empty_query_lists_cache_newest_first(search_client, searcher):
    body = search_client.get("/api/search").json()
    assert [r["video_id"] for r in body["cached"]] == [OTHER_CACHED_ID, CACHED_ID]
    assert body["youtube"] == []
    assert searcher.calls == []


def test_track_with_missing_files_does_not_break_empty_search(settings, searcher):
    """Regressão: pasta com track.json mas sem instrumental.wav derrubava a busca (500)."""
    services = build_services(
        settings, downloader=FakeDownloader(), separator=FakeSeparator(), searcher=searcher
    )

    def meta(video_id: str, kind: str) -> TrackMetadata:
        return TrackMetadata(
            video_id=video_id,
            title=f"Faixa {video_id}",
            channel="Canal",
            duration_s=200,
            source_url=canonical_url(video_id),
            kind=kind,
        )

    # "separate" que perdeu o instrumental.wav: fica de fora e pode ser preparada de novo.
    services.cache.save(meta("eeeeeeeeeee", "separate"))
    # Vídeo de karaokê: não tem instrumental.wav, a data vem do video.mp4.
    services.cache.save(meta("fffffffffff", "video"))
    video = services.cache.video_path("fffffffffff")
    video.write_bytes(b"mp4")
    os.utime(video, (3000, 3000))
    # "video" sem o video.mp4: também fica de fora.
    services.cache.save(meta("ggggggggggg", "video"))

    with TestClient(create_app(settings, services)) as client:
        res = client.get("/api/search", params={"q": ""})
        assert res.status_code == 200
        assert [r["video_id"] for r in res.json()["cached"]] == ["fffffffffff"]
        # O vídeo de karaokê não tem instrumental: 404, não 500.
        assert client.get("/api/tracks/fffffffffff/audio").status_code == 404

    assert not services.cache.is_ready("eeeeeeeeeee")
    assert not services.cache.is_ready("ggggggggggg")
    assert services.cache.is_ready("fffffffffff")


def test_youtube_results_are_memoized(search_client, searcher):
    search_client.get("/api/search", params={"q": "Evidências"})
    search_client.get("/api/search", params={"q": "evidencias "})
    assert len(searcher.calls) == 1


def test_youtube_failure_still_returns_cache(search_client, searcher):
    searcher.fail = True
    response = search_client.get("/api/search", params={"q": "rick"})
    assert response.status_code == 200
    body = response.json()
    assert [r["video_id"] for r in body["cached"]] == [OTHER_CACHED_ID]
    assert body["youtube"] == []
    assert body["youtube_error"]


def test_youtube_results_over_max_duration_are_dropped(search_client, searcher, settings):
    searcher.results = [
        SearchResult(video_id=YT_ID, title="Mix 3 horas", duration_s=settings.max_duration_s + 1),
        SearchResult(video_id="eeeeeeeeeee", title="Música", duration_s=200),
    ]
    body = search_client.get("/api/search", params={"q": "mix"}).json()
    assert [r["video_id"] for r in body["youtube"]] == ["eeeeeeeeeee"]


def test_limit_is_validated(search_client):
    assert search_client.get("/api/search", params={"q": "x", "limit": 0}).status_code == 422
    assert search_client.get("/api/search", params={"q": "x", "limit": 50}).status_code == 422


def test_result_from_flat_entry():
    entry = {
        "id": YT_ID,
        "title": "Música",
        "channel": "Canal",
        "duration": 245.0,
        "thumbnails": [
            {"url": "https://i.ytimg.com/small.jpg", "width": 168},
            {"url": "https://i.ytimg.com/medium.jpg", "width": 336},
            {"url": "https://i.ytimg.com/big.jpg", "width": 720},
        ],
    }
    result = result_from_entry(entry)
    assert result is not None
    assert result.duration_s == 245.0
    assert result.thumbnail_url == "https://i.ytimg.com/medium.jpg"
    assert result_from_entry({"id": "UC1234567890abcdefghijkl", "title": "canal"}) is None
    assert result_from_entry({**entry, "live_status": "is_live"}) is None
    fallback = result_from_entry({"id": YT_ID, "title": "x"})
    assert fallback is not None
    assert fallback.thumbnail_url == f"https://i.ytimg.com/vi/{YT_ID}/mqdefault.jpg"
