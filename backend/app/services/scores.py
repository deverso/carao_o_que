"""Ranking da sessão: as notas das músicas cantadas, guardadas em `scores.json`."""

from __future__ import annotations

import json
import os
import threading
import time
import uuid
from pathlib import Path

from app.models import RankingEntry, ScoreEntry, ScoreInput, ScoreResult
from app.services.cache import TrackCache
from app.services.participants import ParticipantNotFound, ParticipantService

SCORES_FILE = "scores.json"
ANONYMOUS_NAME = "Sem nome"


class ScoreService:
    def __init__(self, path: Path, cache: TrackCache, participants: ParticipantService) -> None:
        self.path = path
        self.cache = cache
        self.participants = participants
        self._lock = threading.Lock()
        self._entries = self._load()

    def _load(self) -> list[ScoreEntry]:
        if not self.path.is_file():
            return []
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            return [ScoreEntry.model_validate(e) for e in data.get("entries", [])]
        except (ValueError, TypeError):
            return []

    def _save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        data = {"entries": [e.model_dump(mode="json") for e in self._entries]}
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, self.path)

    def add(self, body: ScoreInput) -> ScoreResult:
        meta = self.cache.load(body.video_id)
        participant = body.participant_id
        if participant and not self.participants.exists(participant):
            participant = None
        entry = ScoreEntry(
            id=uuid.uuid4().hex[:12],
            video_id=body.video_id,
            title=meta.title if meta else body.video_id,
            participant_id=participant,
            score=body.score,
            created_at=time.time(),
        )
        with self._lock:
            self._entries.append(entry)
            self._save()
        ranking = self.ranking()
        key = self._key(entry)
        position = next(r.position for r in ranking if self._key_of(r) == key)
        return ScoreResult(entry=entry, position=position, ranking=ranking)

    @staticmethod
    def _key(entry: ScoreEntry) -> str:
        return f"p:{entry.participant_id}" if entry.participant_id else f"e:{entry.id}"

    @staticmethod
    def _key_of(row: RankingEntry) -> str:
        return f"p:{row.participant_id}" if row.participant_id else f"e:{row.entry_id}"

    def ranking(self) -> list[RankingEntry]:
        """Melhor nota de cada participante; empate fica com quem chegou primeiro."""
        with self._lock:
            entries = list(self._entries)
        best: dict[str, ScoreEntry] = {}
        for entry in entries:
            key = self._key(entry)
            if key not in best or entry.score > best[key].score:
                best[key] = entry
        ordered = sorted(best.values(), key=lambda e: (-e.score, e.created_at))
        rows: list[RankingEntry] = []
        for i, entry in enumerate(ordered):
            name, photo = ANONYMOUS_NAME, None
            if entry.participant_id:
                try:
                    p = self.participants.get(entry.participant_id)
                    name, photo = p.name, p.photo_url
                except ParticipantNotFound:
                    pass
            # Empate na nota divide a posição (1, 1, 3).
            position = rows[-1].position if rows and rows[-1].score == entry.score else i + 1
            rows.append(
                RankingEntry(
                    position=position,
                    entry_id=entry.id,
                    participant_id=entry.participant_id,
                    name=name,
                    photo_url=photo,
                    score=entry.score,
                    title=entry.title,
                )
            )
        return rows

    def clear(self) -> None:
        with self._lock:
            self._entries = []
            self._save()
