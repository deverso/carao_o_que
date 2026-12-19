"""Contratos REST compartilhados. Espelhados em frontend/src/api/types.ts."""

from __future__ import annotations

from enum import Enum

from pydantic import BaseModel, Field


class JobStatus(str, Enum):
    queued = "queued"
    downloading = "downloading"
    separating = "separating"
    ready = "ready"
    error = "error"


class TrackMetadata(BaseModel):
    video_id: str
    title: str
    artist: str | None = None
    track: str | None = None
    channel: str | None = None
    duration_s: float | None = None
    source_url: str


class TrackStatus(BaseModel):
    video_id: str
    status: JobStatus
    # 0.0–1.0 quando conhecido (download); None quando indeterminado (separação).
    progress: float | None = None
    message: str | None = None
    error: str | None = None
    cached: bool = False
    metadata: TrackMetadata | None = None
    audio_url: str | None = None
    cover_url: str | None = None


class ProcessRequest(BaseModel):
    url: str = Field(min_length=1)


class LyricLine(BaseModel):
    # None quando a letra não é sincronizada (texto simples).
    time_ms: int | None
    text: str


class LyricsSource(str, Enum):
    lrclib = "lrclib"
    manual = "manual"
    none = "none"


class Lyrics(BaseModel):
    video_id: str
    source: LyricsSource
    synced: bool
    offset_ms: int = 0
    lines: list[LyricLine]
    raw: str | None = None


class LyricsUpdate(BaseModel):
    content: str
    # auto detecta LRC pela presença de timestamps.
    format: str = Field(default="auto", pattern="^(auto|lrc|text)$")


class ToolStatus(BaseModel):
    available: bool
    version: str | None = None
    path: str | None = None
    detail: str | None = None


class SeparationStatus(BaseModel):
    demucs_available: bool
    torch_available: bool
    device: str | None = None
    gpu_name: str | None = None
    detail: str | None = None


class HealthResponse(BaseModel):
    status: str
    version: str
    yt_dlp: ToolStatus
    ffmpeg: ToolStatus
    separation: SeparationStatus
    cache_dir: str


class SearchResult(BaseModel):
    video_id: str
    title: str
    channel: str | None = None
    duration_s: float | None = None
    thumbnail_url: str
    source_url: str


class SearchResponse(BaseModel):
    query: str
    results: list[SearchResult]


class NetworkInfo(BaseModel):
    # IPv4 (ou hostname) pelo qual o celular alcança este PC na LAN; None se não detectado.
    lan_ip: str | None = None
