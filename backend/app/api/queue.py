from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status

from app.api.deps import get_services
from app.models import KindUpdate, QueueAdd, QueueItem, QueueMove, QueueResponse
from app.services.container import Services
from app.services.queue import QueueBusy, QueueNotFound
from app.services.youtube import InvalidYouTubeUrl

router = APIRouter(prefix="/api/queue", tags=["queue"])

ServicesDep = Annotated[Services, Depends(get_services)]


def _not_found() -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, "música não está na fila")


@router.get("", response_model=QueueResponse)
async def get_queue(services: ServicesDep) -> QueueResponse:
    """Fila compartilhada entre o PC e os celulares, com o status de cada música."""
    return services.queue.snapshot()


@router.post("", response_model=QueueItem, status_code=status.HTTP_201_CREATED)
async def add_to_queue(body: QueueAdd, services: ServicesDep) -> QueueItem:
    try:
        # Perfil desconhecido (apagado, outro backend) não impede de pôr a música na fila.
        pid = body.participant_id
        if pid is not None and not services.participants.exists(pid):
            pid = None
        video_id = services.queue.add(body.url, pid)
    except InvalidYouTubeUrl as exc:
        raise HTTPException(422, str(exc)) from exc
    return services.queue.item(video_id)


@router.delete("/{video_id}", response_model=QueueResponse)
async def remove_from_queue(video_id: str, services: ServicesDep) -> QueueResponse:
    try:
        services.queue.remove(video_id)
    except QueueNotFound as exc:
        raise _not_found() from exc
    return services.queue.snapshot()


@router.post("/{video_id}/move", response_model=QueueResponse)
async def move_in_queue(video_id: str, body: QueueMove, services: ServicesDep) -> QueueResponse:
    try:
        services.queue.move(video_id, body.delta)
    except QueueNotFound as exc:
        raise _not_found() from exc
    return services.queue.snapshot()


@router.post("/{video_id}/retry", response_model=QueueResponse)
async def retry_in_queue(video_id: str, services: ServicesDep) -> QueueResponse:
    try:
        services.queue.retry(video_id)
    except QueueNotFound as exc:
        raise _not_found() from exc
    return services.queue.snapshot()


@router.post("/{video_id}/kind", response_model=QueueResponse)
async def set_kind(video_id: str, body: KindUpdate, services: ServicesDep) -> QueueResponse:
    """Corrige a detecção: "video" toca o vídeo como está; "separate" separa a voz."""
    try:
        services.queue.set_kind(video_id, body.kind)
    except QueueNotFound as exc:
        raise _not_found() from exc
    except QueueBusy as exc:
        raise HTTPException(409, "a música ainda está sendo preparada") from exc
    return services.queue.snapshot()
