"""Vídeos de fundo do player: baixa uma playlist (só vídeo, até 720p) uma vez e serve do disco."""

from __future__ import annotations

import json
import logging
import re
import threading
from pathlib import Path
from typing import Any, Protocol

from app.models import BackgroundList, BackgroundStatus, BackgroundVideo
from app.services.youtube import JS_RUNTIMES, canonical_url

log = logging.getLogger(__name__)

_VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
PLAYLIST_FILE = "playlist.json"


class BackgroundFetcher(Protocol):
    def list_playlist(self, url: str) -> list[str]:
        """Ids dos vídeos da playlist, na ordem dela."""
        ...

    def download(self, video_id: str, dest: Path) -> None:
        """Baixa só o vídeo (sem áudio) como MP4 em `dest`."""
        ...


class YtDlpBackgroundFetcher:
    """yt-dlp é síncrono: roda na thread do serviço."""

    def _opts(self) -> dict[str, Any]:
        return {"quiet": True, "no_warnings": True, "logger": log, "js_runtimes": JS_RUNTIMES}

    def list_playlist(self, url: str) -> list[str]:
        from yt_dlp import YoutubeDL

        with YoutubeDL({**self._opts(), "extract_flat": "in_playlist"}) as ydl:
            info = ydl.extract_info(url, download=False) or {}
        return [e["id"] for e in info.get("entries") or [] if e and e.get("id")]

    def download(self, video_id: str, dest: Path) -> None:
        from yt_dlp import YoutubeDL

        opts = {
            **self._opts(),
            "noplaylist": True,
            # Só vídeo, H.264 em MP4 (toca em qualquer navegador), até 720p para ficar leve.
            "format": (
                "bv*[height<=720][ext=mp4][vcodec^=avc1]/bv*[height<=720][ext=mp4]/bv*[ext=mp4]"
            ),
            "outtmpl": {"default": str(dest)},
        }
        with YoutubeDL(opts) as ydl:
            ydl.extract_info(canonical_url(video_id), download=True)
        if not dest.is_file():
            raise RuntimeError("yt-dlp terminou mas o vídeo não foi encontrado")


class BackgroundService:
    """Lista a playlist e baixa os vídeos que faltam, um por vez, numa thread de fundo.

    O que já está no disco fica servível na hora; sem rede, vale a última lista salva.
    """

    def __init__(
        self,
        directory: Path,
        playlist_url: str,
        exclude: list[str],
        fetcher: BackgroundFetcher,
    ) -> None:
        self.directory = directory
        self.playlist_url = playlist_url.strip()
        self.exclude = set(exclude)
        self.fetcher = fetcher
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None
        self._ids: list[str] = []
        self._status: BackgroundStatus = "idle" if self.playlist_url else "disabled"
        self._error: str | None = None

    def path(self, video_id: str) -> Path:
        return self.directory / f"{video_id}.mp4"

    def start(self) -> bool:
        """Começa a listar/baixar em segundo plano (uma vez por processo)."""
        with self._lock:
            if self._status == "disabled" or self._thread is not None:
                return False
            self._status = "listing"
            self._thread = threading.Thread(target=self._run, name="backgrounds", daemon=True)
        self._thread.start()
        return True

    def wait(self, timeout: float | None = None) -> None:
        """Só para testes: espera a thread terminar."""
        if self._thread is not None:
            self._thread.join(timeout)

    def _set(self, status: BackgroundStatus, error: str | None = None) -> None:
        with self._lock:
            self._status = status
            self._error = error

    def _saved_ids(self) -> list[str]:
        try:
            data = json.loads((self.directory / PLAYLIST_FILE).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return []
        return [i for i in data.get("ids", []) if isinstance(i, str)]

    def _run(self) -> None:
        self.directory.mkdir(parents=True, exist_ok=True)
        try:
            ids = self.fetcher.list_playlist(self.playlist_url)
            (self.directory / PLAYLIST_FILE).write_text(
                json.dumps({"url": self.playlist_url, "ids": ids}), encoding="utf-8"
            )
        except Exception as exc:  # noqa: BLE001 - sem rede: usa a última lista salva
            log.warning("não deu para listar a playlist de fundo: %s", exc)
            ids = self._saved_ids()
            if not ids:
                self._set("error", f"não deu para listar a playlist: {exc}")
                return
        ids = [i for i in dict.fromkeys(ids) if _VIDEO_ID.match(i) and i not in self.exclude]
        with self._lock:
            self._ids = ids
            self._status = "downloading"

        # O YouTube às vezes recusa (403) e na hora seguinte deixa: os que falharam
        # ganham uma segunda tentativa no fim da rodada.
        missing = [i for i in ids if not self.path(i).is_file()]
        for _ in range(2):
            missing = [i for i in missing if not self._download(i)]
        error = f"{len(missing)} vídeo(s) não baixaram" if missing else None
        self._set("done", error)

    def _download(self, video_id: str) -> bool:
        tmp = self.directory / f"{video_id}.tmp.mp4"
        try:
            tmp.unlink(missing_ok=True)
            self.fetcher.download(video_id, tmp)
            tmp.replace(self.path(video_id))  # só aparece na lista quando está inteiro
        except Exception as exc:  # noqa: BLE001 - um vídeo ruim não para os outros
            log.warning("vídeo de fundo %s falhou: %s", video_id, exc)
            tmp.unlink(missing_ok=True)
            return False
        log.info("vídeo de fundo baixado: %s", video_id)
        return True

    def summary(self) -> BackgroundList:
        with self._lock:
            ids, status, error = list(self._ids), self._status, self._error
        if not ids and status != "disabled":
            # Antes de listar (ou sem rede), o que já foi baixado vale.
            ids = [i for i in self._saved_ids() if i not in self.exclude]
        ready = [i for i in ids if self.path(i).is_file()]
        return BackgroundList(
            videos=[BackgroundVideo(video_id=i, url=f"/api/backgrounds/{i}/video") for i in ready],
            total=len(ids),
            status=status,
            error=error,
        )
