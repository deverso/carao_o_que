from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import FileResponse

from app.api.deps import get_services
from app.models import Participant, ParticipantInput, ParticipantUpdate
from app.services.container import Services
from app.services.participants import InvalidPhoto, ParticipantNotFound

router = APIRouter(prefix="/api/participants", tags=["participants"])

ServicesDep = Annotated[Services, Depends(get_services)]


def _not_found() -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, "participante não encontrado")


@router.get("", response_model=list[Participant])
async def list_participants(services: ServicesDep) -> list[Participant]:
    return services.participants.list()


@router.post("", response_model=Participant, status_code=status.HTTP_201_CREATED)
async def create_participant(body: ParticipantInput, services: ServicesDep) -> Participant:
    """Cria o perfil de quem entrou pelo celular (nome + selfie em data URL)."""
    try:
        return services.participants.create(body.name, body.photo)
    except (InvalidPhoto, ValueError) as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("/{participant_id}", response_model=Participant)
async def get_participant(participant_id: str, services: ServicesDep) -> Participant:
    try:
        return services.participants.get(participant_id)
    except ParticipantNotFound as exc:
        raise _not_found() from exc


@router.put("/{participant_id}", response_model=Participant)
async def update_participant(
    participant_id: str, body: ParticipantUpdate, services: ServicesDep
) -> Participant:
    try:
        return services.participants.update(participant_id, body.name, body.photo)
    except ParticipantNotFound as exc:
        raise _not_found() from exc
    except (InvalidPhoto, ValueError) as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("/{participant_id}/photo")
async def get_photo(participant_id: str, services: ServicesDep) -> FileResponse:
    try:
        path, media = services.participants.photo(participant_id)
    except ParticipantNotFound as exc:
        raise _not_found() from exc
    return FileResponse(path, media_type=media)
