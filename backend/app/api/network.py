from __future__ import annotations

import asyncio
from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.deps import get_services
from app.models import NetworkInfo
from app.services import network
from app.services.container import Services

router = APIRouter(prefix="/api", tags=["network"])

ServicesDep = Annotated[Services, Depends(get_services)]


@router.get("/network", response_model=NetworkInfo)
async def get_network(services: ServicesDep) -> NetworkInfo:
    """IP do PC na LAN, para o QR Code que abre a tela do celular."""
    lan_host = await asyncio.to_thread(network.resolve_lan_host, services.settings.lan_host)
    return NetworkInfo(lan_ip=lan_host)
