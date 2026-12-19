from __future__ import annotations

import threading
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.models import TrackMetadata
from app.services.container import Services, build_services
from app.services.youtube import ProgressCallback, canonical_url

VIDEO_ID = "dQw4w9WgXcQ"
URL = f"https://www.youtube.com/watch?v={VIDEO_ID}"


class FakeDownloader:
    def __init__(self) -> None:
        self.metadata_calls = 0
        self.download_calls = 0
        self.fail_with: Exception | None = None
        self.duration_s: float = 212.0
        # Permite segurar o download para inspecionar estados intermediários.
        self.gate: threading.Event | None = None

    def fetch_metadata(self, video_id: str) -> TrackMetadata:
        self.metadata_calls += 1
        return TrackMetadata(
            video_id=video_id,
            title="Rick Astley - Never Gonna Give You Up (Official Video)",
            channel="Rick Astley",
            duration_s=self.duration_s,
            source_url=canonical_url(video_id),
        )

    def download(self, video_id: str, dest: Path, on_progress: ProgressCallback) -> Path:
        self.download_calls += 1
        on_progress(0.5, "baixando áudio")
        if self.gate is not None:
            self.gate.wait(timeout=5)
        if self.fail_with:
            raise self.fail_with
        audio = dest / "source.webm"
        audio.write_bytes(b"fake-audio")
        (dest / "cover.jpg").write_bytes(b"\xff\xd8\xff fake jpeg")
        return audio


class FakeSeparator:
    def __init__(self) -> None:
        self.calls = 0
        self.fail_with: Exception | None = None

    def separate(self, source: Path, instrumental_out: Path) -> str:
        self.calls += 1
        if self.fail_with:
            raise self.fail_with
        # WAV mínimo válido o bastante para servir bytes; conteúdo é irrelevante.
        instrumental_out.write_bytes(b"RIFF" + bytes(range(256)) * 4)
        return "cpu"


def search_entry(video_id: str, title: str, duration: float | None = 200.0, **extra: Any) -> dict:
    """Entrada no formato `extract_flat` do yt-dlp."""
    return {"id": video_id, "title": title, "duration": duration, "channel": "Canal", **extra}


class FakeSearcher:
    def __init__(self) -> None:
        self.calls: list[tuple[str, int]] = []
        self.entries: list[dict] = []
        self.fail_with: Exception | None = None

    def search(self, query: str, count: int) -> list[dict]:
        self.calls.append((query, count))
        if self.fail_with:
            raise self.fail_with
        return self.entries


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(cache_dir=tmp_path / "cache", lrclib_base_url="https://lrclib.test")


@pytest.fixture
def downloader() -> FakeDownloader:
    return FakeDownloader()


@pytest.fixture
def separator() -> FakeSeparator:
    return FakeSeparator()


@pytest.fixture
def searcher() -> FakeSearcher:
    return FakeSearcher()


@pytest.fixture
def services(
    settings: Settings,
    downloader: FakeDownloader,
    separator: FakeSeparator,
    searcher: FakeSearcher,
) -> Services:
    return build_services(settings, downloader=downloader, separator=separator, searcher=searcher)


@pytest.fixture
def client(settings: Settings, services: Services) -> Iterator[TestClient]:
    with TestClient(create_app(settings, services)) as test_client:
        yield test_client
