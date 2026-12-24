from __future__ import annotations

import threading
from collections.abc import Iterator
from pathlib import Path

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
        self.title = "Rick Astley - Never Gonna Give You Up (Official Video)"
        self.video_calls = 0
        # Permite segurar o download para inspecionar estados intermediários.
        self.gate: threading.Event | None = None

    def fetch_metadata(self, video_id: str) -> TrackMetadata:
        self.metadata_calls += 1
        return TrackMetadata(
            video_id=video_id,
            title=self.title,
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

    def download_video(self, video_id: str, dest: Path, on_progress: ProgressCallback) -> Path:
        self.video_calls += 1
        on_progress(0.5, "baixando vídeo")
        video = dest / "video.mp4"
        video.write_bytes(b"fake-video")
        (dest / "cover.jpg").write_bytes(b"\xff\xd8\xff fake jpeg")
        return video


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


@pytest.fixture(autouse=True)
def _no_background_playlist(monkeypatch: pytest.MonkeyPatch) -> None:
    # Testes não baixam a playlist de fundo de verdade (test_backgrounds liga com um dublê).
    monkeypatch.setenv("KARAOKE_BACKGROUND_PLAYLIST_URL", "")


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(
        cache_dir=tmp_path / "cache", lrclib_base_url="https://lrclib.test", word_alignment=False
    )


@pytest.fixture
def downloader() -> FakeDownloader:
    return FakeDownloader()


@pytest.fixture
def separator() -> FakeSeparator:
    return FakeSeparator()


@pytest.fixture
def services(settings: Settings, downloader: FakeDownloader, separator: FakeSeparator) -> Services:
    return build_services(settings, downloader=downloader, separator=separator)


@pytest.fixture
def client(settings: Settings, services: Services) -> Iterator[TestClient]:
    with TestClient(create_app(settings, services)) as test_client:
        yield test_client
