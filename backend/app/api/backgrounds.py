from __future__ import annotations

import re
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import FileResponse

from app.api.deps import get_services
from app.models import BackgroundList
from app.services.container import Services

router = APIRouter(prefix="/api/backgrounds", tags=["backgrounds"])

ServicesDep = Annotated[Services, Depends(get_services)]
_VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")


@router.get("", response_model=BackgroundList)
async def list_backgrounds(services: ServicesDep) -> BackgroundList:
    """Vídeos de fundo já baixados (os que faltam continuam baixando em segundo plano)."""
    return services.backgrounds.summary()


@router.get("/{video_id}/video")
async def get_background(video_id: str, services: ServicesDep) -> FileResponse:
    if not _VIDEO_ID.match(video_id):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "video_id inválido")
    path = services.backgrounds.path(video_id)
    if video_id in services.backgrounds.exclude or not path.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "vídeo de fundo não disponível")
    return FileResponse(path, media_type="video/mp4")
