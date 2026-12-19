"""Estado do player do PC, para o celular mostrar a letra no mesmo ponto.

Fica só em memória: é um retrato do momento, sem valor depois que o backend reinicia.
"""

from __future__ import annotations

import time
from collections.abc import Callable

from app.models import PlaybackReport, PlaybackState

# Sem notícias do PC por mais que isso, considera que ele parou (aba fechada, sem rede).
STALE_AFTER_S = 10.0


class PlaybackService:
    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._report = PlaybackReport()
        self._at = clock()

    def report(self, report: PlaybackReport) -> None:
        self._report = report
        self._at = self._clock()

    def current(self) -> PlaybackState:
        elapsed = self._clock() - self._at
        report = self._report
        live = report.video_id is not None and elapsed <= STALE_AFTER_S
        playing = report.playing and live
        position = report.position_s + (elapsed if playing else 0)
        return PlaybackState(
            **report.model_dump(exclude={"position_s", "playing"}),
            position_s=round(position, 3),
            playing=playing,
            live=live,
        )
