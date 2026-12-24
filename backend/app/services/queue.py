"""Fila de músicas compartilhada (PC e celulares), guardada no backend.

Gravada em `queue.json` dentro do diretório de cache para sobreviver a reinícios.
"""

from __future__ import annotations

import json
import logging
import os
import threading
import time
from collections.abc import Callable
from pathlib import Path

from pydantic import BaseModel

from app.models import LyricsStatus, QueueItem, QueueResponse, TrackMetadata
from app.services.jobs import JobManager
from app.services.youtube import extract_video_id

log = logging.getLogger(__name__)

QUEUE_FILE = "queue.json"


class _Entry(BaseModel):
    video_id: str
    url: str
    added_at: float
    participant_id: str | None = None


class _Stored(BaseModel):
    version: int = 0
    items: list[_Entry] = []


class QueueBusy(RuntimeError):
    """A música ainda está sendo preparada."""


class QueueNotFound(KeyError):
    pass


class QueueService:
    def __init__(
        self,
        path: Path,
        jobs: JobManager,
        lyrics_status: Callable[[str, TrackMetadata], LyricsStatus] | None = None,
    ) -> None:
        self.path = path
        self.jobs = jobs
        # Diz se a faixa pronta tem letra (a fila do PC pula as que não têm).
        self.lyrics_status = lyrics_status
        self._lock = threading.Lock()
        self._state = self._load()

    def _load(self) -> _Stored:
        if not self.path.is_file():
            return _Stored()
        try:
            return _Stored.model_validate_json(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            log.warning("fila em %s ilegível; começando vazia", self.path)
            return _Stored()

    def _save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".json.tmp")
        tmp.write_text(
            json.dumps(self._state.model_dump(mode="json"), ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        os.replace(tmp, self.path)

    def _changed(self) -> None:
        self._state.version += 1
        self._save()

    def _index(self, video_id: str) -> int:
        for i, entry in enumerate(self._state.items):
            if entry.video_id == video_id:
                return i
        raise QueueNotFound(video_id)

    def snapshot(self) -> QueueResponse:
        """Fila com o status de cada faixa.

        Uma faixa que o backend não conhece mais (reiniciou no meio do preparo) é reenviada.
        """
        with self._lock:
            entries = list(self._state.items)
            version = self._state.version
        items = []
        for entry in entries:
            track = self.jobs.status(entry.video_id)
            if track is None:
                try:
                    track, _ = self.jobs.submit(entry.url)
                except Exception:  # noqa: BLE001 - URL antiga inválida não derruba a fila
                    log.exception("não foi possível reenviar %s", entry.video_id)
            lyrics = None
            if self.lyrics_status and track and track.status == "ready" and track.metadata:
                try:
                    lyrics = self.lyrics_status(entry.video_id, track.metadata)
                except Exception:  # noqa: BLE001 - cache ilegível não derruba a fila
                    log.exception("letra de %s ilegível", entry.video_id)
            items.append(QueueItem(**entry.model_dump(), track=track, lyrics_status=lyrics))
        return QueueResponse(version=version, items=items)

    def item(self, video_id: str) -> QueueItem:
        for item in self.snapshot().items:
            if item.video_id == video_id:
                return item
        raise QueueNotFound(video_id)

    def add(self, url: str, participant_id: str | None = None) -> str:
        """Enfileira o processamento e põe no fim da fila. Repetida não duplica."""
        video_id = extract_video_id(url)  # InvalidYouTubeUrl sobe para a API
        self.jobs.submit(url)
        with self._lock:
            try:
                self._index(video_id)
            except QueueNotFound:
                entry = _Entry(
                    video_id=video_id,
                    url=url,
                    added_at=time.time(),
                    participant_id=participant_id,
                )
                self._state.items.append(entry)
                self._changed()
        return video_id

    def remove(self, video_id: str) -> None:
        with self._lock:
            del self._state.items[self._index(video_id)]
            self._changed()

    def move(self, video_id: str, delta: int) -> None:
        with self._lock:
            items = self._state.items
            src = self._index(video_id)
            dst = src + delta
            if delta == 0 or not 0 <= dst < len(items):
                return
            items.insert(dst, items.pop(src))
            self._changed()

    def set_kind(self, video_id: str, kind: str) -> None:
        """Corrige a detecção de karaokê: refaz o preparo como vídeo ou separando a voz."""
        with self._lock:
            url = self._state.items[self._index(video_id)].url
        if self.jobs.busy(video_id):
            raise QueueBusy(video_id)
        self.jobs.cache.reset(video_id, kind)
        self.jobs.submit(url)
        with self._lock:
            self._changed()

    def retry(self, video_id: str) -> None:
        with self._lock:
            url = self._state.items[self._index(video_id)].url
        self.jobs.submit(url)
