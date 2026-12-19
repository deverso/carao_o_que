"""Busca de músicas no YouTube (yt-dlp `ytsearch`) para a tela do celular."""

from __future__ import annotations

import logging
import re
import time
from collections.abc import Callable
from typing import Any, Protocol

from app.models import SearchResult
from app.services.youtube import JS_RUNTIMES, canonical_url

log = logging.getLogger(__name__)

_VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
# Busca um pouco mais que o limite: lives, mixes e duplicados são descartados depois.
_EXTRA_FETCH = 8
_MAX_CACHE_ENTRIES = 200


class SearchError(RuntimeError):
    """Falha ao consultar o YouTube (rede, bloqueio, yt-dlp)."""


class Searcher(Protocol):
    def search(self, query: str, count: int) -> list[dict[str, Any]]:
        """Retorna entradas cruas (formato `extract_flat` do yt-dlp), em ordem de relevância."""
        ...


def normalize_query(query: str) -> str:
    return " ".join(query.split())


def thumbnail_url(video_id: str) -> str:
    return f"https://i.ytimg.com/vi/{video_id}/mqdefault.jpg"


def results_from_entries(
    entries: list[dict[str, Any]], max_duration_s: float, limit: int
) -> list[SearchResult]:
    """Converte entradas do yt-dlp em resultados, mantendo só o que o pipeline aceita."""
    results: list[SearchResult] = []
    seen: set[str] = set()
    for entry in entries:
        video_id = entry.get("id")
        title = entry.get("title")
        if not isinstance(video_id, str) or not _VIDEO_ID.match(video_id) or not title:
            continue  # canais/playlists ou entradas quebradas
        if video_id in seen:
            continue
        duration = entry.get("duration")
        # Sem duração = live/estreia; acima do limite = o /process recusaria.
        if not isinstance(duration, int | float) or duration <= 0 or duration > max_duration_s:
            continue
        seen.add(video_id)
        results.append(
            SearchResult(
                video_id=video_id,
                title=str(title),
                channel=entry.get("channel") or entry.get("uploader"),
                duration_s=float(duration),
                thumbnail_url=thumbnail_url(video_id),
                source_url=canonical_url(video_id),
            )
        )
        if len(results) >= limit:
            break
    return results


class YtDlpSearcher:
    """Implementação real. yt-dlp é síncrono: chamar em thread (asyncio.to_thread)."""

    def search(self, query: str, count: int) -> list[dict[str, Any]]:
        from yt_dlp import YoutubeDL

        opts: dict[str, Any] = {
            "quiet": True,
            "no_warnings": True,
            "logger": log,
            # Só lista os resultados; não abre cada vídeo (rápido o bastante para digitar).
            "extract_flat": True,
            "skip_download": True,
            "js_runtimes": JS_RUNTIMES,
        }
        with YoutubeDL(opts) as ydl:
            info = ydl.extract_info(f"ytsearch{count}:{query}", download=False)
        return list((info or {}).get("entries") or [])


class SearchService:
    def __init__(
        self,
        searcher: Searcher,
        *,
        max_duration_s: float,
        limit: int = 10,
        ttl_s: float = 600.0,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._searcher = searcher
        self._max_duration_s = max_duration_s
        self._limit = limit
        self._ttl_s = ttl_s
        self._clock = clock
        self._cache: dict[str, tuple[float, list[SearchResult]]] = {}

    def search(self, query: str) -> list[SearchResult]:
        """Bloqueante (rede). A API chama via asyncio.to_thread."""
        query = normalize_query(query)
        key = query.casefold()
        now = self._clock()
        hit = self._cache.get(key)
        if hit and now - hit[0] < self._ttl_s:
            return hit[1]

        try:
            entries = self._searcher.search(query, self._limit + _EXTRA_FETCH)
        except Exception as exc:  # yt-dlp levanta vários tipos (DownloadError, URLError...)
            log.warning("busca falhou para %r: %s", query, exc)
            raise SearchError(str(exc)) from exc

        results = results_from_entries(entries, self._max_duration_s, self._limit)
        if len(self._cache) >= _MAX_CACHE_ENTRIES:
            self._cache.pop(next(iter(self._cache)))  # descarta o mais antigo
        self._cache[key] = (now, results)
        return results
