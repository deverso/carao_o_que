from __future__ import annotations

import re
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from fastapi.responses import FileResponse

from app.api.deps import get_services
from app.models import (
    Lyrics,
    LyricsOptions,
    LyricsUpdate,
    Melody,
    ProcessRequest,
    TrackLoudness,
    TrackMetadata,
    TrackStatus,
)
from app.services.container import Services
from app.services.youtube import InvalidYouTubeUrl

router = APIRouter(prefix="/api/tracks", tags=["tracks"])

ServicesDep = Annotated[Services, Depends(get_services)]
_VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")


def _check_id(video_id: str) -> str:
    if not _VIDEO_ID.match(video_id):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "video_id inválido")
    return video_id


def _metadata(services: Services, video_id: str) -> TrackMetadata:
    meta = services.cache.load(video_id)
    if meta is None:
        job = services.jobs.jobs.get(video_id)
        meta = job.metadata if job else None
    if meta is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "faixa desconhecida; processe a URL antes")
    return meta


@router.post("/process", response_model=TrackStatus)
async def process(body: ProcessRequest, services: ServicesDep, response: Response) -> TrackStatus:
    try:
        track_status, created = services.jobs.submit(body.url)
    except InvalidYouTubeUrl as exc:
        raise HTTPException(422, str(exc)) from exc
    response.status_code = status.HTTP_202_ACCEPTED if created else status.HTTP_200_OK
    return track_status


@router.get("/{video_id}/status", response_model=TrackStatus)
async def get_status(video_id: str, services: ServicesDep) -> TrackStatus:
    track_status = services.jobs.status(_check_id(video_id))
    if track_status is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "faixa não encontrada")
    return track_status


@router.get("/{video_id}/audio")
async def get_audio(video_id: str, services: ServicesDep) -> FileResponse:
    _check_id(video_id)
    path = services.cache.instrumental_path(video_id)
    # Vídeo de karaokê não tem instrumental: 404 em vez de 500 no FileResponse.
    if not services.cache.is_ready(video_id) or not path.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "instrumental ainda não está pronto")
    # FileResponse do Starlette responde a cabeçalhos Range com 206 (seek no navegador).
    return FileResponse(path, media_type="audio/wav")


@router.get("/{video_id}/video")
async def get_video(video_id: str, services: ServicesDep) -> FileResponse:
    path = services.cache.video_path(_check_id(video_id))
    if not path.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "vídeo não disponível")
    return FileResponse(path, media_type="video/mp4")


@router.get("/{video_id}/loudness", response_model=TrackLoudness)
async def get_loudness(video_id: str, services: ServicesDep) -> TrackLoudness:
    """Ganho para nivelar a música e alvo da voz do microfone (mede na primeira vez)."""
    _check_id(video_id)
    if not services.cache.is_ready(video_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "faixa ainda não está pronta")
    loudness = await services.loudness.get(video_id)
    if loudness is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "não foi possível medir o volume")
    return loudness


@router.get("/{video_id}/melody", response_model=Melody)
async def get_melody(video_id: str, services: ServicesDep) -> Melody:
    """Melodia da voz original para a pontuação (extrai na primeira vez)."""
    _check_id(video_id)
    if not services.cache.is_ready(video_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "faixa ainda não está pronta")
    melody = await services.melody.get(video_id)
    if melody is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "esta faixa não tem voz para pontuar")
    return melody


@router.get("/{video_id}/cover")
async def get_cover(video_id: str, services: ServicesDep) -> FileResponse:
    path = services.cache.cover_path(_check_id(video_id))
    if not path.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "capa não encontrada")
    return FileResponse(path, media_type="image/jpeg")


@router.get("/{video_id}/lyrics", response_model=Lyrics)
async def get_lyrics(
    video_id: str,
    services: ServicesDep,
    refresh: Annotated[bool, Query(description="ignora o cache e busca de novo no LRCLIB")] = False,
) -> Lyrics:
    meta = _metadata(services, _check_id(video_id))
    return await services.lyrics.get(video_id, meta, refresh=refresh)


@router.put("/{video_id}/lyrics", response_model=Lyrics)
async def put_lyrics(video_id: str, body: LyricsUpdate, services: ServicesDep) -> Lyrics:
    _metadata(services, _check_id(video_id))
    return await services.lyrics.save_manual(video_id, body.content, body.format)


@router.delete("/{video_id}/lyrics", status_code=status.HTTP_204_NO_CONTENT)
async def delete_lyrics(video_id: str, services: ServicesDep) -> None:
    """Remove a letra manual/em cache; o próximo GET volta a consultar o LRCLIB."""
    services.lyrics.clear_manual(_check_id(video_id))


@router.get("/{video_id}/lyrics/options", response_model=LyricsOptions)
async def lyrics_options(
    video_id: str,
    services: ServicesDep,
    q: Annotated[
        str | None,
        Query(max_length=200, description="pesquisa da pessoa no lugar do título do vídeo"),
    ] = None,
) -> LyricsOptions:
    """Letras disponíveis no LRCLIB para escolher a versão certa."""
    meta = _metadata(services, _check_id(video_id))
    return await services.lyrics.options(video_id, meta, q)


@router.put("/{video_id}/lyrics/lrclib/{lrclib_id}", response_model=Lyrics)
async def choose_lrclib(video_id: str, lrclib_id: int, services: ServicesDep) -> Lyrics:
    """Usa um registro específico do LRCLIB como letra da faixa."""
    _metadata(services, _check_id(video_id))
    lyrics = await services.lyrics.use_lrclib_record(video_id, lrclib_id)
    if lyrics is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "registro não encontrado no LRCLIB")
    return lyrics
