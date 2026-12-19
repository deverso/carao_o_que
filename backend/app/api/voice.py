from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends
from starlette.concurrency import run_in_threadpool

from app.api.deps import get_services
from app.models import VoiceDevices, VoiceParams, VoiceStart, VoiceStatus
from app.services.container import Services

router = APIRouter(prefix="/api/voice", tags=["voice"])

ServicesDep = Annotated[Services, Depends(get_services)]


@router.get("/devices", response_model=VoiceDevices)
async def list_devices(services: ServicesDep) -> VoiceDevices:
    """Microfones e fones que o retorno nativo consegue abrir."""
    return await run_in_threadpool(services.voice.devices)


@router.post("", response_model=VoiceStatus)
async def start_voice(body: VoiceStart, services: ServicesDep) -> VoiceStatus:
    """Liga (ou religa) o retorno de voz nativo com os aparelhos e efeitos escolhidos."""
    return await run_in_threadpool(services.voice.start, body)


@router.put("/params", response_model=VoiceStatus)
async def update_params(body: VoiceParams, services: ServicesDep) -> VoiceStatus:
    return services.voice.update(body)


@router.get("", response_model=VoiceStatus)
async def voice_status(services: ServicesDep) -> VoiceStatus:
    """Nota cantada, nível e latência agora (a UI lê para pontuar e mostrar os medidores)."""
    return services.voice.status()


@router.delete("", response_model=VoiceStatus)
async def stop_voice(services: ServicesDep) -> VoiceStatus:
    await run_in_threadpool(services.voice.stop)
    return services.voice.status()
