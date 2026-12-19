"""Jobs assíncronos de processamento: URL do YouTube -> instrumental em cache.

Máquina de estados:
    queued -> downloading -> separating -> ready
    qualquer estado não final -> error
    error -> queued (nova tentativa)
"""

from __future__ import annotations

import asyncio
import logging
import threading
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field

from app.config import Settings
from app.models import JobStatus, TrackMetadata, TrackStatus
from app.services.cache import TrackCache
from app.services.karaoke import SEPARATE, VIDEO, looks_like_karaoke
from app.services.separator import Separator
from app.services.youtube import Downloader, extract_video_id

log = logging.getLogger(__name__)

ALLOWED_TRANSITIONS: dict[JobStatus, set[JobStatus]] = {
    JobStatus.queued: {JobStatus.downloading, JobStatus.error},
    # downloading -> ready: vídeo que já é karaokê não passa pela separação.
    JobStatus.downloading: {JobStatus.separating, JobStatus.ready, JobStatus.error},
    JobStatus.separating: {JobStatus.ready, JobStatus.error},
    JobStatus.ready: set(),
    JobStatus.error: {JobStatus.queued},
}


class InvalidTransition(RuntimeError):
    pass


@dataclass
class Job:
    video_id: str
    status: JobStatus = JobStatus.queued
    progress: float | None = None
    message: str | None = None
    error: str | None = None
    metadata: TrackMetadata | None = None
    history: list[JobStatus] = field(default_factory=lambda: [JobStatus.queued])
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def transition(self, new: JobStatus, message: str | None = None) -> None:
        with self._lock:
            if new not in ALLOWED_TRANSITIONS[self.status]:
                raise InvalidTransition(f"{self.status.value} -> {new.value} não permitido")
            log.info("job %s: %s -> %s", self.video_id, self.status.value, new.value)
            self.status = new
            self.history.append(new)
            self.message = message
            self.progress = 1.0 if new == JobStatus.ready else None
            if new != JobStatus.error:
                self.error = None

    def fail(self, error: str) -> None:
        self.transition(JobStatus.error, "falha no processamento")
        self.error = error

    def set_progress(self, progress: float | None, message: str | None = None) -> None:
        with self._lock:
            self.progress = progress
            if message:
                self.message = message


def track_urls(video_id: str) -> tuple[str, str]:
    return f"/api/tracks/{video_id}/audio", f"/api/tracks/{video_id}/cover"


def ready_status(meta: TrackMetadata, cached: bool) -> TrackStatus:
    audio, cover = track_urls(meta.video_id)
    video = meta.kind == VIDEO
    return TrackStatus(
        video_id=meta.video_id,
        status=JobStatus.ready,
        progress=1.0,
        cached=cached,
        metadata=meta,
        audio_url=None if video else audio,
        cover_url=cover,
        video_url=f"/api/tracks/{meta.video_id}/video" if video else None,
    )


class JobManager:
    def __init__(
        self,
        settings: Settings,
        cache: TrackCache,
        downloader: Downloader,
        separator: Separator,
    ) -> None:
        self.settings = settings
        self.cache = cache
        self.downloader = downloader
        self.separator = separator
        self.jobs: dict[str, Job] = {}
        self._tasks: dict[str, asyncio.Task[None]] = {}
        # Uma faixa por vez: Demucs ocupa toda a GPU/CPU.
        self._worker_lock = asyncio.Lock()
        # Chamados (em segundo plano) quando uma faixa fica pronta, ex.: escolher a letra.
        self.on_ready: list[Callable[[str, TrackMetadata], Awaitable[None]]] = []
        self._background: set[asyncio.Task[None]] = set()

    def status(self, video_id: str) -> TrackStatus | None:
        meta = self.cache.load(video_id)
        if meta is not None:
            return ready_status(meta, cached=True)
        job = self.jobs.get(video_id)
        if job is None:
            return None
        return TrackStatus(
            video_id=video_id,
            status=job.status,
            progress=job.progress,
            message=job.message,
            error=job.error,
            metadata=job.metadata,
        )

    def busy(self, video_id: str) -> bool:
        job = self.jobs.get(video_id)
        return job is not None and job.status not in (JobStatus.error, JobStatus.ready)

    def submit(self, url: str) -> tuple[TrackStatus, bool]:
        """Enfileira a URL. Retorna (status, criou_job). Cache hit não cria job."""
        video_id = extract_video_id(url)

        meta = self.cache.load(video_id)
        if meta is not None:
            log.info("cache hit: %s", video_id)
            return ready_status(meta, cached=True), False

        job = self.jobs.get(video_id)
        if job is not None and job.status not in (JobStatus.error, JobStatus.ready):
            return self.status(video_id), False  # type: ignore[return-value]

        if job is not None and job.status == JobStatus.error:
            job.transition(JobStatus.queued, "nova tentativa")
        else:
            job = Job(video_id=video_id, message="na fila")
            self.jobs[video_id] = job

        log.info("cache miss: %s, enfileirando", video_id)
        self._tasks[video_id] = asyncio.create_task(self._run(job))
        return self.status(video_id), True  # type: ignore[return-value]

    async def wait(self, video_id: str) -> None:
        task = self._tasks.get(video_id)
        if task is not None:
            await task

    async def _run(self, job: Job) -> None:
        async with self._worker_lock:
            try:
                await asyncio.to_thread(self._pipeline, job)
            except Exception as exc:  # noqa: BLE001 - erro vira estado visível na API
                log.exception("job %s falhou", job.video_id)
                job.fail(str(exc) or exc.__class__.__name__)
                return
        # Fora da trava: a próxima separação já pode começar.
        if job.metadata is not None:
            for hook in self.on_ready:
                task = asyncio.create_task(self._safe(hook, job.video_id, job.metadata))
                self._background.add(task)
                task.add_done_callback(self._background.discard)

    @staticmethod
    async def _safe(
        hook: Callable[[str, TrackMetadata], Awaitable[None]], video_id: str, meta: TrackMetadata
    ) -> None:
        try:
            await hook(video_id, meta)
        except Exception:  # noqa: BLE001 - extra opcional, não derruba a faixa
            log.exception("%s: tarefa pós-preparo falhou", video_id)

    def _pipeline(self, job: Job) -> None:
        video_id = job.video_id
        self.cache.clear_partial(video_id)
        dest = self.cache.ensure_dir(video_id)

        job.transition(JobStatus.downloading, "lendo metadados")
        meta = self.downloader.fetch_metadata(video_id)
        job.metadata = meta
        if meta.duration_s and meta.duration_s > self.settings.max_duration_s:
            raise ValueError(
                f"vídeo muito longo ({int(meta.duration_s)}s); "
                f"limite é {self.settings.max_duration_s}s (KARAOKE_MAX_DURATION_S)"
            )
        # Vídeo que já é karaokê: baixa e toca como está, sem separar nem buscar letra.
        kind = self.cache.kind_override(video_id) or (
            VIDEO if looks_like_karaoke(meta) else SEPARATE
        )
        meta = meta.model_copy(update={"kind": kind})
        job.metadata = meta
        if kind == VIDEO:
            log.info("job %s: já é karaokê, baixando o vídeo", video_id)
            self.downloader.download_video(video_id, dest, job.set_progress)
            self.cache.save(meta)
            job.transition(JobStatus.ready, "pronto (vídeo de karaokê)")
            return
        audio = self.downloader.download(video_id, dest, job.set_progress)

        job.transition(JobStatus.separating, "separando a voz (Demucs)")
        device = self.separator.separate(audio, self.cache.instrumental_path(video_id))
        log.info("job %s: separação concluída em %s", video_id, device)

        self.cache.save(meta)
        job.transition(JobStatus.ready, f"pronto (separado em {device})")
