from __future__ import annotations

import pytest

from app.services.search import (
    SearchError,
    SearchService,
    YtDlpSearcher,
    normalize_query,
    results_from_entries,
    thumbnail_url,
)
from tests.conftest import search_entry

A, B, C, D = "aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc", "ddddddddddd"


def test_normalize_query_collapses_whitespace():
    assert (
        normalize_query("  Evidências   Chitãozinho \t& Xororó ")
        == "Evidências Chitãozinho & Xororó"
    )


def test_results_keep_order_and_build_urls():
    results = results_from_entries(
        [search_entry(A, "Primeira"), search_entry(B, "Segunda", uploader="Outro", channel=None)],
        max_duration_s=1200,
        limit=10,
    )
    assert [r.video_id for r in results] == [A, B]
    assert results[0].thumbnail_url == thumbnail_url(A)
    assert results[0].source_url == f"https://www.youtube.com/watch?v={A}"
    assert results[0].channel == "Canal"
    assert results[1].channel == "Outro"  # cai para uploader


def test_results_drop_what_the_pipeline_would_reject():
    entries = [
        search_entry(A, "Ok"),
        search_entry(A, "Duplicado"),
        search_entry(B, "Live", duration=None),
        search_entry(C, "Mix de 3 horas", duration=3 * 3600),
        search_entry("curto", "Id inválido"),
        search_entry(D, ""),
        {"id": "UC1234567890123456789012", "title": "Canal", "duration": None},
    ]
    results = results_from_entries(entries, max_duration_s=1200, limit=10)
    assert [r.title for r in results] == ["Ok"]


def test_results_respect_limit():
    entries = [search_entry(f"{i:011d}", f"Faixa {i}") for i in range(20)]
    assert len(results_from_entries(entries, max_duration_s=1200, limit=5)) == 5


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def test_service_caches_by_normalized_query(searcher):
    searcher.entries = [search_entry(A, "Faixa")]
    service = SearchService(searcher, max_duration_s=1200, limit=10, ttl_s=60)
    first = service.search("Evidências  ")
    second = service.search("evidências")
    assert first == second
    assert len(searcher.calls) == 1
    # pede mais que o limite, para sobrar depois de descartar lives e mixes
    assert searcher.calls[0][1] > 10


def test_service_cache_expires(searcher):
    clock = Clock()
    searcher.entries = [search_entry(A, "Faixa")]
    service = SearchService(searcher, max_duration_s=1200, ttl_s=60, clock=clock)
    service.search("faixa")
    clock.now += 61
    service.search("faixa")
    assert len(searcher.calls) == 2


def test_service_does_not_cache_failures(searcher):
    service = SearchService(searcher, max_duration_s=1200)
    searcher.fail_with = OSError("sem rede")
    with pytest.raises(SearchError):
        service.search("faixa")
    searcher.fail_with = None
    searcher.entries = [search_entry(A, "Faixa")]
    assert [r.video_id for r in service.search("faixa")] == [A]


def test_ytdlp_searcher_uses_ytsearch_and_flat_extraction(monkeypatch):
    import yt_dlp

    seen: dict = {}

    class FakeYoutubeDL:
        def __init__(self, opts):
            seen["opts"] = opts

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def extract_info(self, url, download):
            seen["url"], seen["download"] = url, download
            return {"entries": [search_entry(A, "Faixa")]}

    monkeypatch.setattr(yt_dlp, "YoutubeDL", FakeYoutubeDL)
    entries = YtDlpSearcher().search("evidências", 18)
    assert seen["url"] == "ytsearch18:evidências"
    assert seen["download"] is False
    assert seen["opts"]["extract_flat"] is True
    assert [e["id"] for e in entries] == [A]


# ---- API ---------------------------------------------------------------------------------


def test_api_search_returns_similar_titles(client, searcher):
    searcher.entries = [
        search_entry(A, "Chitãozinho & Xororó - Evidências", channel="Sertanejo"),
        search_entry(B, "Evidências (Ao Vivo)", duration=301),
    ]
    resp = client.get("/api/search", params={"q": "  evidencias "})
    assert resp.status_code == 200
    body = resp.json()
    assert body["query"] == "evidencias"
    assert [r["video_id"] for r in body["results"]] == [A, B]
    assert body["results"][0]["thumbnail_url"].endswith(f"/{A}/mqdefault.jpg")
    assert body["results"][1]["duration_s"] == 301


def test_api_search_validates_query(client, searcher):
    assert client.get("/api/search").status_code == 422
    assert client.get("/api/search", params={"q": "a"}).status_code == 422
    assert client.get("/api/search", params={"q": "   a  "}).status_code == 422
    assert client.get("/api/search", params={"q": "x" * 121}).status_code == 422
    assert searcher.calls == []


def test_api_search_maps_failure_to_502(client, searcher):
    searcher.fail_with = RuntimeError("HTTP 429")
    resp = client.get("/api/search", params={"q": "evidências"})
    assert resp.status_code == 502
    assert "YouTube" in resp.json()["detail"]
