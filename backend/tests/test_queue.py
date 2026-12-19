from __future__ import annotations

import time

from fastapi.testclient import TestClient

from app.main import create_app
from app.services.container import build_services
from tests.conftest import URL, VIDEO_ID, FakeDownloader, FakeSeparator

OTHER = "aaaaaaaaaaa"
THIRD = "bbbbbbbbbbb"


def _wait_ready(client, video_id: str) -> dict:
    for _ in range(300):
        items = {i["video_id"]: i for i in client.get("/api/queue").json()["items"]}
        track = items[video_id]["track"]
        if track and track["status"] in {"ready", "error"}:
            return items[video_id]
        time.sleep(0.01)
    raise AssertionError("job não terminou")


def _ids(body: dict) -> list[str]:
    return [i["video_id"] for i in body["items"]]


def test_empty_queue(client):
    assert client.get("/api/queue").json() == {"version": 0, "items": []}


def test_add_processes_and_is_shared(client, downloader):
    resp = client.post("/api/queue", json={"url": URL})
    assert resp.status_code == 201
    item = resp.json()
    assert item["video_id"] == VIDEO_ID
    assert item["url"] == URL
    assert item["track"]["status"] in {"queued", "downloading", "separating", "ready"}

    done = _wait_ready(client, VIDEO_ID)
    assert done["track"]["status"] == "ready"
    assert done["track"]["audio_url"] == f"/api/tracks/{VIDEO_ID}/audio"

    # Adicionar de novo (outro aparelho) não duplica nem reprocessa.
    client.post("/api/queue", json={"url": f"https://youtu.be/{VIDEO_ID}"})
    body = client.get("/api/queue").json()
    assert _ids(body) == [VIDEO_ID]
    assert body["version"] == 1
    assert downloader.download_calls == 1


def test_invalid_url(client):
    resp = client.post("/api/queue", json={"url": "https://vimeo.com/1"})
    assert resp.status_code == 422
    assert client.get("/api/queue").json()["items"] == []


def test_move_and_remove(client):
    for vid in (VIDEO_ID, OTHER, THIRD):
        client.post("/api/queue", json={"url": vid})

    body = client.post(f"/api/queue/{THIRD}/move", json={"delta": -1}).json()
    assert _ids(body) == [VIDEO_ID, THIRD, OTHER]
    # Nas pontas não faz nada.
    body = client.post(f"/api/queue/{VIDEO_ID}/move", json={"delta": -1}).json()
    assert _ids(body) == [VIDEO_ID, THIRD, OTHER]
    assert client.post(f"/api/queue/{OTHER}/move", json={"delta": 5}).status_code == 422

    body = client.delete(f"/api/queue/{THIRD}").json()
    assert _ids(body) == [VIDEO_ID, OTHER]
    assert client.delete(f"/api/queue/{THIRD}").status_code == 404
    assert client.post(f"/api/queue/{THIRD}/move", json={"delta": 1}).status_code == 404


def test_retry_after_error(client, downloader):
    downloader.fail_with = RuntimeError("HTTP 403")
    client.post("/api/queue", json={"url": URL})
    assert _wait_ready(client, VIDEO_ID)["track"]["status"] == "error"

    downloader.fail_with = None
    body = client.post(f"/api/queue/{VIDEO_ID}/retry").json()
    assert body["items"][0]["track"]["status"] != "error"
    assert _wait_ready(client, VIDEO_ID)["track"]["status"] == "ready"
    assert client.post(f"/api/queue/{OTHER}/retry").status_code == 404


def test_queue_survives_restart_and_resubmits_lost_jobs(settings, client, downloader):
    downloader.fail_with = None
    client.post("/api/queue", json={"url": URL})
    _wait_ready(client, VIDEO_ID)
    client.post("/api/queue", json={"url": OTHER})
    client.post(f"/api/queue/{OTHER}/move", json={"delta": -1})
    assert (settings.cache_dir / "queue.json").is_file()

    # "Reinicia" o backend: serviços novos, mesmo diretório de cache.
    downloader2 = FakeDownloader()
    services = build_services(settings, downloader=downloader2, separator=FakeSeparator())
    with TestClient(create_app(settings, services)) as fresh:
        body = fresh.get("/api/queue").json()
        assert _ids(body) == [OTHER, VIDEO_ID]
        items = {i["video_id"]: i for i in body["items"]}
        # A pronta vem do cache; a que estava no meio do caminho foi reenviada.
        assert items[VIDEO_ID]["track"]["status"] == "ready"
        assert items[OTHER]["track"] is not None
        assert _wait_ready(fresh, OTHER)["track"]["status"] == "ready"


def test_corrupt_queue_file_starts_empty(settings, downloader, separator):
    settings.cache_dir.mkdir(parents=True, exist_ok=True)
    (settings.cache_dir / "queue.json").write_text("{quebrado", encoding="utf-8")
    services = build_services(settings, downloader=downloader, separator=separator)
    with TestClient(create_app(settings, services)) as client:
        assert client.get("/api/queue").json()["items"] == []
