"""Ingestão do YouTube via yt-dlp: metadados, áudio e capa."""

from __future__ import annotations

import logging
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any, Protocol
from urllib.parse import parse_qs, urlparse

from app.models import TrackMetadata

log = logging.getLogger(__name__)

_VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
_YT_HOSTS = {
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtu.be",
    "www.youtube-nocookie.com",
    "youtube-nocookie.com",
}


class InvalidYouTubeUrl(ValueError):
    pass


def extract_video_id(url: str) -> str:
    """Extrai o video_id de URLs watch, youtu.be, shorts, embed, live ou de um id puro."""
    url = url.strip()
    if _VIDEO_ID.match(url):
        return url
    if "://" not in url:
        url = "https://" + url
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if host not in _YT_HOSTS:
        raise InvalidYouTubeUrl(f"não é uma URL do YouTube: {url}")

    candidate: str | None = None
    if host == "youtu.be":
        candidate = parsed.path.lstrip("/").split("/")[0]
    elif parsed.path == "/watch":
        candidate = parse_qs(parsed.query).get("v", [None])[0]
    else:
        parts = [p for p in parsed.path.split("/") if p]
        if len(parts) >= 2 and parts[0] in {"shorts", "embed", "live", "v"}:
            candidate = parts[1]

    if not candidate or not _VIDEO_ID.match(candidate):
        raise InvalidYouTubeUrl(f"não foi possível achar o id do vídeo em: {url}")
    return candidate


def canonical_url(video_id: str) -> str:
    return f"https://www.youtube.com/watch?v={video_id}"


JS_RUNTIMES: dict[str, dict[str, Any]] = {"deno": {}, "node": {}}

ProgressCallback = Callable[[float | None, str | None], None]


class Downloader(Protocol):
    def fetch_metadata(self, video_id: str) -> TrackMetadata: ...

    def download(self, video_id: str, dest: Path, on_progress: ProgressCallback) -> Path:
        """Baixa áudio + capa em `dest`. Retorna o caminho do áudio baixado."""
        ...

    def download_video(self, video_id: str, dest: Path, on_progress: ProgressCallback) -> Path:
        """Baixa o vídeo (com som) + capa em `dest`, como video.mp4."""
        ...


def metadata_from_info(video_id: str, info: dict[str, Any]) -> TrackMetadata:
    return TrackMetadata(
        video_id=video_id,
        title=info.get("title") or video_id,
        artist=info.get("artist") or info.get("creator"),
        track=info.get("track"),
        channel=info.get("channel") or info.get("uploader"),
        duration_s=info.get("duration"),
        source_url=canonical_url(video_id),
    )


class YtDlpDownloader:
    """Implementação real. yt-dlp é síncrono: chamar em thread (asyncio.to_thread)."""

    def _base_opts(self) -> dict[str, Any]:
        return {
            "quiet": True,
            "no_warnings": True,
            "noplaylist": True,
            "logger": log,
            # O YouTube exige um runtime JS; deno vem com yt-dlp[deno], node é alternativa.
            "js_runtimes": JS_RUNTIMES,
        }

    def fetch_metadata(self, video_id: str) -> TrackMetadata:
        from yt_dlp import YoutubeDL

        with YoutubeDL(self._base_opts()) as ydl:
            info = ydl.extract_info(canonical_url(video_id), download=False)
        return metadata_from_info(video_id, info or {})

    def download_video(self, video_id: str, dest: Path, on_progress: ProgressCallback) -> Path:
        from yt_dlp import YoutubeDL

        def hook(d: dict[str, Any]) -> None:
            if d.get("status") == "downloading":
                total = d.get("total_bytes") or d.get("total_bytes_estimate")
                done = d.get("downloaded_bytes") or 0
                on_progress(min(done / total, 1.0) if total else None, "baixando vídeo")

        opts = {
            **self._base_opts(),
            # MP4 (H.264 + AAC) toca em qualquer navegador; até 1080p.
            "format": "bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/bv*+ba/b",
            "merge_output_format": "mp4",
            "outtmpl": {"default": str(dest / "video.%(ext)s"), "thumbnail": str(dest / "cover")},
            "writethumbnail": True,
            "postprocessors": [{"key": "FFmpegThumbnailsConvertor", "format": "jpg"}],
            "progress_hooks": [hook],
        }
        with YoutubeDL(opts) as ydl:
            ydl.extract_info(canonical_url(video_id), download=True)
        video = dest / "video.mp4"
        if not video.is_file():
            others = [p for p in dest.glob("video.*") if p.suffix not in {".part", ".ytdl"}]
            if not others:
                raise RuntimeError("yt-dlp terminou mas o vídeo não foi encontrado")
            others[0].rename(video)
        on_progress(1.0, "download concluído")
        return video

    def download(self, video_id: str, dest: Path, on_progress: ProgressCallback) -> Path:
        from yt_dlp import YoutubeDL

        def hook(d: dict[str, Any]) -> None:
            if d.get("status") == "downloading":
                total = d.get("total_bytes") or d.get("total_bytes_estimate")
                done = d.get("downloaded_bytes") or 0
                on_progress(min(done / total, 1.0) if total else None, "baixando áudio")
            elif d.get("status") == "finished":
                on_progress(1.0, "download concluído")

        opts = {
            **self._base_opts(),
            "format": "bestaudio/best",
            "outtmpl": {"default": str(dest / "source.%(ext)s"), "thumbnail": str(dest / "cover")},
            "writethumbnail": True,
            "postprocessors": [{"key": "FFmpegThumbnailsConvertor", "format": "jpg"}],
            "progress_hooks": [hook],
        }
        with YoutubeDL(opts) as ydl:
            info = ydl.extract_info(canonical_url(video_id), download=True)

        requested = (info or {}).get("requested_downloads") or []
        if requested and requested[0].get("filepath"):
            audio = Path(requested[0]["filepath"])
        else:
            matches = [p for p in dest.glob("source.*") if p.suffix not in {".part", ".ytdl"}]
            if not matches:
                raise RuntimeError("yt-dlp terminou mas o arquivo de áudio não foi encontrado")
            audio = matches[0]
        if not (dest / "cover.jpg").is_file():
            log.warning("capa não baixada para %s", video_id)
        return audio
