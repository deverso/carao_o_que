"""Busca de músicas pelo nome: faixas já processadas (cache) + resultados do YouTube."""

from __future__ import annotations

import asyncio
import logging
import re
import time
import unicodedata
from typing import Any, Protocol

from app.models import SearchResponse, SearchResult, TrackMetadata
from app.services.cache import TrackCache
from app.services.youtube import JS_RUNTIMES

log = logging.getLogger(__name__)

_VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")


class YouTubeSearcher(Protocol):
    def search(self, query: str, limit: int) -> list[SearchResult]: ...


def _thumbnail(video_id: str, info: dict[str, Any]) -> str:
    thumbs = [t for t in info.get("thumbnails") or [] if t.get("url")]
    # Prefere uma miniatura pequena (a lista do yt-dlp vem da menor para a maior).
    for thumb in thumbs:
        if (thumb.get("width") or 0) >= 300:
            return thumb["url"]
    if thumbs:
        return thumbs[-1]["url"]
    return f"https://i.ytimg.com/vi/{video_id}/mqdefault.jpg"


def result_from_entry(entry: dict[str, Any]) -> SearchResult | None:
    video_id = entry.get("id")
    if not isinstance(video_id, str) or not _VIDEO_ID.match(video_id):
        return None
    # Transmissões ao vivo não servem para karaokê.
    if entry.get("live_status") in {"is_live", "is_upcoming"}:
        return None
    return SearchResult(
        video_id=video_id,
        title=entry.get("title") or video_id,
        channel=entry.get("channel") or entry.get("uploader"),
        duration_s=entry.get("duration"),
        thumbnail_url=_thumbnail(video_id, entry),
    )


class YtDlpSearcher:
    """Usa o `ytsearchN:` do yt-dlp com extract_flat (só a página de resultados, ~1–2 s)."""

    def search(self, query: str, limit: int) -> list[SearchResult]:
        from yt_dlp import YoutubeDL

        opts = {
            "quiet": True,
            "no_warnings": True,
            "logger": log,
            "extract_flat": "in_playlist",
            "skip_download": True,
            "js_runtimes": JS_RUNTIMES,
        }
        with YoutubeDL(opts) as ydl:
            info = ydl.extract_info(f"ytsearch{limit}:{query}", download=False)
        entries = (info or {}).get("entries") or []
        return [r for r in (result_from_entry(e) for e in entries if e) if r is not None]


def normalize(text: str) -> str:
    """Minúsculas, sem acento e sem pontuação: 'Evidências!' -> 'evidencias'."""
    decomposed = unicodedata.normalize("NFKD", text.casefold())
    plain = "".join(c for c in decomposed if not unicodedata.combining(c))
    return " ".join(re.sub(r"[^\w]+", " ", plain).split())


def _haystack(meta: TrackMetadata) -> str:
    parts = [meta.title, meta.artist, meta.track, meta.channel]
    return normalize(" ".join(p for p in parts if p))


class SearchService:
    def __init__(
        self,
        cache: TrackCache,
        youtube: YouTubeSearcher,
        ttl_s: float = 600.0,
        max_entries: int = 200,
        max_duration_s: float | None = None,
    ) -> None:
        self.cache = cache
        self.youtube = youtube
        # Vídeos mais longos que isso o /process recusaria (lives antigas, mixes de horas).
        self.max_duration_s = max_duration_s
        self.ttl_s = ttl_s
        self.max_entries = max_entries
        self._memo: dict[tuple[str, int], tuple[float, list[SearchResult]]] = {}

    def cached_tracks(self, query: str) -> list[SearchResult]:
        """Faixas prontas no cache cujo título/artista/canal contém todas as palavras da busca.

        Busca vazia lista todas, das mais recentes para as mais antigas.
        """
        terms = normalize(query).split()
        found: list[tuple[float, SearchResult]] = []
        if not self.cache.root.is_dir():
            return []
        for path in self.cache.root.iterdir():
            if not path.is_dir() or not _VIDEO_ID.match(path.name):
                continue
            try:
                meta = self.cache.load(path.name)
            except (OSError, ValueError):
                log.warning("track.json ilegível em %s", path)
                continue
            if meta is None:
                continue
            haystack = _haystack(meta)
            if not all(term in haystack for term in terms):
                continue
            result = SearchResult(
                video_id=meta.video_id,
                title=meta.title,
                channel=meta.artist or meta.channel,
                duration_s=meta.duration_s,
                thumbnail_url=f"/api/tracks/{meta.video_id}/cover",
                cached=True,
            )
            try:
                # Mais recente = arquivo tocável mais novo (vídeo de karaokê ou instrumental).
                mtime = self.cache.media_path(meta.video_id, meta.kind).stat().st_mtime
            except OSError:  # apagado entre o load e o stat
                log.warning("faixa %s sem arquivo de áudio/vídeo; fora da busca", meta.video_id)
                continue
            found.append((mtime, result))
        found.sort(key=lambda item: item[0], reverse=True)
        return [result for _, result in found]

    def _too_long(self, result: SearchResult) -> bool:
        limit = self.max_duration_s
        return limit is not None and result.duration_s is not None and result.duration_s > limit

    async def _youtube(self, query: str, limit: int) -> list[SearchResult]:
        key = (normalize(query), limit)
        now = time.monotonic()
        hit = self._memo.get(key)
        if hit and now - hit[0] < self.ttl_s:
            return hit[1]
        results = await asyncio.to_thread(self.youtube.search, query, limit)
        if len(self._memo) >= self.max_entries:
            self._memo.pop(next(iter(self._memo)))
        self._memo[key] = (now, results)
        return results

    async def search(self, query: str, limit: int = 8) -> SearchResponse:
        query = query.strip()
        cached = self.cached_tracks(query)
        if not query:
            return SearchResponse(query=query, cached=cached[:50])

        cached_ids = {r.video_id for r in cached}
        error: str | None = None
        youtube: list[SearchResult] = []
        try:
            raw = await self._youtube(query, limit)
        except Exception as exc:  # yt-dlp levanta tipos variados (rede, extrator, ...)
            log.warning("busca no YouTube falhou para %r: %s", query, exc)
            error = "não foi possível buscar no YouTube agora"
        else:
            for result in raw:
                if result.video_id in cached_ids or self._too_long(result):
                    continue
                # Já processada, mas o nome no cache não bateu com a busca.
                ready = self.cache.is_ready(result.video_id)
                youtube.append(result.model_copy(update={"cached": ready}))
        return SearchResponse(query=query, cached=cached, youtube=youtube, youtube_error=error)
