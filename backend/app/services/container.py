"""Montagem dos serviços. Os testes trocam downloader/separator por dublês."""

from __future__ import annotations

from dataclasses import dataclass

from app.config import Settings
from app.services.cache import TrackCache
from app.services.jobs import JobManager
from app.services.lyrics import LrclibClient, LyricsService
from app.services.search import Searcher, SearchService, YtDlpSearcher
from app.services.separator import DemucsSeparator, Separator
from app.services.youtube import Downloader, YtDlpDownloader


@dataclass
class Services:
    settings: Settings
    cache: TrackCache
    jobs: JobManager
    lyrics: LyricsService
    search: SearchService


def build_services(
    settings: Settings,
    downloader: Downloader | None = None,
    separator: Separator | None = None,
    lrclib: LrclibClient | None = None,
    searcher: Searcher | None = None,
) -> Services:
    cache = TrackCache(settings.cache_dir)
    jobs = JobManager(
        settings,
        cache,
        downloader or YtDlpDownloader(),
        separator or DemucsSeparator(settings),
    )
    lyrics = LyricsService(cache, lrclib or LrclibClient(settings))
    search = SearchService(
        searcher or YtDlpSearcher(),
        max_duration_s=settings.max_duration_s,
        limit=settings.search_limit,
        ttl_s=settings.search_cache_ttl_s,
    )
    return Services(settings=settings, cache=cache, jobs=jobs, lyrics=lyrics, search=search)
