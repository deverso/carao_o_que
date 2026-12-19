from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, status

from app.api.deps import get_services
from app.models import RankingEntry, ScoreInput, ScoreResult
from app.services.container import Services

router = APIRouter(prefix="/api/scores", tags=["scores"])

ServicesDep = Annotated[Services, Depends(get_services)]


@router.post("", response_model=ScoreResult, status_code=status.HTTP_201_CREATED)
async def add_score(body: ScoreInput, services: ServicesDep) -> ScoreResult:
    """Registra a nota de quem acabou de cantar e devolve o ranking."""
    return services.scores.add(body)


@router.get("", response_model=list[RankingEntry])
async def ranking(services: ServicesDep) -> list[RankingEntry]:
    return services.scores.ranking()


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
async def clear(services: ServicesDep) -> None:
    """Zera o ranking (nova festa)."""
    services.scores.clear()
