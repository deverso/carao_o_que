from __future__ import annotations

import asyncio
from typing import Annotated

from fastapi import APIRouter, Depends

from app import __version__
from app.api.deps import get_services
from app.models import HealthResponse
from app.services import system
from app.services.container import Services

router = APIRouter()


@router.get("/health", response_model=HealthResponse)
async def health(services: Annotated[Services, Depends(get_services)]) -> HealthResponse:
    ffmpeg, separation = await asyncio.gather(
        asyncio.to_thread(system.check_ffmpeg),
        asyncio.to_thread(system.detect_separation),
    )
    yt = system.check_yt_dlp()
    ok = yt.available and ffmpeg.available and separation.demucs_available
    return HealthResponse(
        status="ok" if ok else "degraded",
        version=__version__,
        yt_dlp=yt,
        ffmpeg=ffmpeg,
        separation=separation,
        cache_dir=str(services.settings.cache_dir),
    )
