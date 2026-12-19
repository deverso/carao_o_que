from __future__ import annotations

import asyncio
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.deps import get_services
from app.models import NetworkInfo, SearchResponse
from app.services import network
from app.services.container import Services
from app.services.search import SearchError, normalize_query

router = APIRouter(prefix="/api", tags=["search"])

ServicesDep = Annotated[Services, Depends(get_services)]


@router.get("/search", response_model=SearchResponse)
async def search(
    services: ServicesDep,
    q: Annotated[str, Query(min_length=2, max_length=120, description="nome da música")],
) -> SearchResponse:
    query = normalize_query(q)
    if len(query) < 2:
        raise HTTPException(422, "digite ao menos 2 letras")
    try:
        results = await asyncio.to_thread(services.search.search, query)
    except SearchError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "não consegui buscar no YouTube") from exc
    return SearchResponse(query=query, results=results)


@router.get("/network", response_model=NetworkInfo)
async def get_network(services: ServicesDep) -> NetworkInfo:
    lan_host = await asyncio.to_thread(network.resolve_lan_host, services.settings.lan_host)
    return NetworkInfo(lan_ip=lan_host)
