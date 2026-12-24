"""Ponto de entrada: uvicorn app.main:app --reload"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import __version__
from app.api import (
    backgrounds,
    health,
    network,
    participants,
    playback,
    queue,
    scores,
    search,
    tracks,
    voice,
)
from app.config import Settings, get_settings
from app.services.container import Services, build_services

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


def create_app(settings: Settings | None = None, services: Services | None = None) -> FastAPI:
    settings = settings or get_settings()
    services = services or build_services(settings)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        services.backgrounds.start()  # baixa os vídeos de fundo em segundo plano
        yield

    app = FastAPI(title="Cara O Quê?", version=__version__, lifespan=lifespan)
    app.state.services = services
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Content-Range", "Accept-Ranges", "Content-Length"],
    )
    app.include_router(health.router)
    app.include_router(tracks.router)
    app.include_router(search.router)
    app.include_router(network.router)
    app.include_router(queue.router)
    app.include_router(participants.router)
    app.include_router(playback.router)
    app.include_router(scores.router)
    app.include_router(voice.router)
    app.include_router(backgrounds.router)
    return app


app = create_app()
