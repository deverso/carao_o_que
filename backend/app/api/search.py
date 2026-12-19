from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.api.deps import get_services
from app.models import SearchResponse
from app.services.container import Services

router = APIRouter(prefix="/api", tags=["search"])

ServicesDep = Annotated[Services, Depends(get_services)]


@router.get("/search", response_model=SearchResponse)
async def search(
    services: ServicesDep,
    q: Annotated[
        str, Query(max_length=200, description="nome da música; vazio lista o cache")
    ] = "",
    limit: Annotated[int, Query(ge=1, le=20, description="máximo de resultados do YouTube")] = 8,
) -> SearchResponse:
    """Músicas já processadas que batem com a busca, seguidas dos resultados do YouTube."""
    return await services.search.search(q, limit)
