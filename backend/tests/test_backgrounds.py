from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.services.backgrounds import PLAYLIST_FILE, BackgroundService
from app.services.container import build_services

PLAYLIST = "https://www.youtube.com/playlist?list=PLtest"
IDS = ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"]


class FakeFetcher:
    def __init__(self, ids: list[str] | None = None) -> None:
        self.ids = IDS if ids is None else ids
        self.list_error: Exception | None = None
        self.fail: set[str] = set()
        self.fail_once: set[str] = set()
        self.downloads: list[str] = []

    def list_playlist(self, url: str) -> list[str]:
        if self.list_error:
            raise self.list_error
        return list(self.ids)

    def download(self, video_id: str, dest: Path) -> None:
        self.downloads.append(video_id)
        if video_id in self.fail_once:
            self.fail_once.discard(video_id)
            raise RuntimeError("HTTP Error 403: Forbidden")
        if video_id in self.fail:
            dest.write_bytes(b"metade")
            raise RuntimeError("caiu")
        dest.write_bytes(b"fake-mp4 " + video_id.encode())


def _service(tmp_path: Path, fetcher: FakeFetcher, exclude: list[str] | None = None):
    return BackgroundService(tmp_path / "bg", PLAYLIST, exclude or [], fetcher)


def test_baixa_todos_menos_os_excluidos(tmp_path: Path) -> None:
    fetcher = FakeFetcher()
    service = _service(tmp_path, fetcher, exclude=["bbbbbbbbbbb"])
    assert service.start()
    assert not service.start()  # uma vez por processo
    service.wait(5)
    summary = service.summary()
    assert summary.status == "done"
    assert summary.total == 2
    assert [v.video_id for v in summary.videos] == ["aaaaaaaaaaa", "ccccccccccc"]
    assert summary.videos[0].url == "/api/backgrounds/aaaaaaaaaaa/video"
    assert fetcher.downloads == ["aaaaaaaaaaa", "ccccccccccc"]
    assert not service.path("bbbbbbbbbbb").exists()


def test_nao_baixa_de_novo_o_que_ja_esta_no_disco(tmp_path: Path) -> None:
    first = _service(tmp_path, FakeFetcher())
    first.start()
    first.wait(5)
    fetcher = FakeFetcher()
    again = _service(tmp_path, fetcher)
    again.start()
    again.wait(5)
    assert fetcher.downloads == []
    assert len(again.summary().videos) == 3


def test_falha_de_um_video_nao_para_os_outros_nem_deixa_arquivo_pela_metade(
    tmp_path: Path,
) -> None:
    fetcher = FakeFetcher()
    fetcher.fail = {"aaaaaaaaaaa"}
    service = _service(tmp_path, fetcher)
    service.start()
    service.wait(5)
    summary = service.summary()
    assert [v.video_id for v in summary.videos] == ["bbbbbbbbbbb", "ccccccccccc"]
    assert summary.error == "1 vídeo(s) não baixaram"
    assert list((tmp_path / "bg").glob("*.tmp.mp4")) == []


def test_falha_passageira_ganha_segunda_tentativa(tmp_path: Path) -> None:
    fetcher = FakeFetcher()
    fetcher.fail_once = {"aaaaaaaaaaa"}
    service = _service(tmp_path, fetcher)
    service.start()
    service.wait(5)
    assert fetcher.downloads == ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc", "aaaaaaaaaaa"]
    summary = service.summary()
    assert len(summary.videos) == 3
    assert summary.error is None


def test_sem_rede_usa_a_ultima_lista_salva(tmp_path: Path) -> None:
    first = _service(tmp_path, FakeFetcher())
    first.start()
    first.wait(5)
    offline = FakeFetcher()
    offline.list_error = OSError("sem rede")
    service = _service(tmp_path, offline)
    # Antes de terminar de listar, o que está no disco já vale.
    assert len(service.summary().videos) == 3
    service.start()
    service.wait(5)
    assert service.summary().status == "done"
    assert len(service.summary().videos) == 3


def test_sem_rede_e_sem_lista_salva_vira_erro(tmp_path: Path) -> None:
    offline = FakeFetcher()
    offline.list_error = OSError("sem rede")
    service = _service(tmp_path, offline)
    service.start()
    service.wait(5)
    summary = service.summary()
    assert summary.status == "error"
    assert summary.videos == []


def test_playlist_vazia_desliga(tmp_path: Path) -> None:
    service = BackgroundService(tmp_path / "bg", "", [], FakeFetcher())
    assert not service.start()
    assert service.summary().status == "disabled"


def test_lista_salva_ignora_ids_invalidos(tmp_path: Path) -> None:
    directory = tmp_path / "bg"
    directory.mkdir()
    (directory / PLAYLIST_FILE).write_text(json.dumps({"ids": ["../../etc", 3, "aaaaaaaaaaa"]}))
    (directory / "aaaaaaaaaaa.mp4").write_bytes(b"x")
    offline = FakeFetcher()
    offline.list_error = OSError("sem rede")
    service = BackgroundService(directory, PLAYLIST, [], offline)
    service.start()
    service.wait(5)
    assert [v.video_id for v in service.summary().videos] == ["aaaaaaaaaaa"]


@pytest.fixture
def bg_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("KARAOKE_BACKGROUND_PLAYLIST_URL", PLAYLIST)
    settings = Settings(
        cache_dir=tmp_path / "cache",
        word_alignment=False,
        background_exclude=["ccccccccccc"],
    )
    fetcher = FakeFetcher()
    services = build_services(settings, background_fetcher=fetcher)
    with TestClient(create_app(settings, services)) as client:
        services.backgrounds.wait(5)  # o início do app dispara o download
        yield client, settings


def test_api_lista_e_serve_os_videos(bg_client) -> None:
    client, settings = bg_client
    assert settings.resolved_backgrounds_dir == settings.cache_dir.parent / "backgrounds"
    body = client.get("/api/backgrounds").json()
    assert body["status"] == "done"
    assert body["total"] == 2
    assert [v["video_id"] for v in body["videos"]] == ["aaaaaaaaaaa", "bbbbbbbbbbb"]
    response = client.get(body["videos"][0]["url"])
    assert response.status_code == 200
    assert response.headers["content-type"] == "video/mp4"
    assert response.content == b"fake-mp4 aaaaaaaaaaa"


def test_api_recusa_excluido_desconhecido_e_id_invalido(bg_client) -> None:
    client, settings = bg_client
    # Mesmo com o arquivo no disco, o excluído não é servido.
    (settings.resolved_backgrounds_dir / "ccccccccccc.mp4").write_bytes(b"x")
    assert client.get("/api/backgrounds/ccccccccccc/video").status_code == 404
    assert client.get("/api/backgrounds/zzzzzzzzzzz/video").status_code == 404
    assert client.get("/api/backgrounds/ruim/video").status_code == 400


def test_sem_playlist_a_api_responde_desligado(client) -> None:
    body = client.get("/api/backgrounds").json()
    assert body == {"videos": [], "total": 0, "status": "disabled", "error": None}
