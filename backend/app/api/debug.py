"""DEBUG TEMPORÁRIO: conferir de onde veio a letra. Remover este arquivo e a linha
`app.include_router(debug.router)` em main.py quando não for mais necessário."""

from __future__ import annotations

from typing import Annotated

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from app.api.deps import get_services
from app.api.tracks import _check_id, _metadata
from app.models import Lyrics, LyricsSourceInfo
from app.services.container import Services
from app.services.lyrics import LrclibClient, guess_artist_title, source_info

router = APIRouter(prefix="/api/debug/tracks", tags=["debug"])
ServicesDep = Annotated[Services, Depends(get_services)]


class DebugCandidate(LyricsSourceInfo):
    preview: str | None = None  # primeiras linhas da letra


class LyricsDebug(BaseModel):
    query_artist: str | None
    query_title: str
    video_duration_s: float | None
    source: str
    used: LyricsSourceInfo | None
    candidates: list[DebugCandidate]
    error: str | None = None


def _preview(record: dict) -> str:
    raw = record.get("plainLyrics") or record.get("syncedLyrics") or ""
    lines = [ln for ln in raw.splitlines() if ln.strip()][:3]
    return " / ".join(lines)


@router.get("/{video_id}/lyrics", response_model=LyricsDebug)
async def lyrics_debug(video_id: str, services: ServicesDep) -> LyricsDebug:
    meta = _metadata(services, _check_id(video_id))
    artist, title = guess_artist_title(meta)
    current = await services.lyrics.get(video_id, meta)
    client: LrclibClient = services.lyrics.client
    candidates: list[DebugCandidate] = []
    error = None
    try:
        ranked = client.rank(await client.search(artist, title), meta.duration_s)
        candidates = [
            DebugCandidate(**source_info(r).model_dump(), preview=_preview(r)) for r in ranked
        ]
    except httpx.HTTPError as exc:
        error = f"LRCLIB indisponível: {exc}"
    return LyricsDebug(
        query_artist=artist,
        query_title=title,
        video_duration_s=meta.duration_s,
        source=current.source.value,
        used=current.source_info,
        candidates=candidates,
        error=error,
    )


@router.put("/{video_id}/lyrics/lrclib/{lrclib_id}", response_model=Lyrics)
async def use_candidate(video_id: str, lrclib_id: int, services: ServicesDep) -> Lyrics:
    _metadata(services, _check_id(video_id))
    lyrics = await services.lyrics.use_lrclib_record(video_id, lrclib_id)
    if lyrics is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "registro não encontrado no LRCLIB")
    return lyrics
