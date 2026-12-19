from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.deps import get_services
from app.models import PlaybackReport, PlaybackState
from app.services.container import Services

router = APIRouter(prefix="/api/playback", tags=["playback"])

ServicesDep = Annotated[Services, Depends(get_services)]


@router.get("", response_model=PlaybackState)
async def get_playback(services: ServicesDep) -> PlaybackState:
    """O que está tocando no PC agora (o celular usa para mostrar a letra junto)."""
    return services.playback.current()


@router.put("", response_model=PlaybackState)
async def report_playback(body: PlaybackReport, services: ServicesDep) -> PlaybackState:
    services.playback.report(body)
    return services.playback.current()
