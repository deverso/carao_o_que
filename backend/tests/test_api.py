from app.services import system
from tests.conftest import URL, VIDEO_ID


def test_health_reports_dependencies(client, monkeypatch):
    from app.models import SeparationStatus

    monkeypatch.setattr(
        system,
        "detect_separation",
        lambda: SeparationStatus(demucs_available=False, torch_available=False),
    )
    resp = client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] in {"ok", "degraded"}
    assert body["yt_dlp"]["available"] is True
    assert "available" in body["ffmpeg"]
    assert body["separation"]["demucs_available"] is False
    assert body["status"] == "degraded"


def _process_until_ready(client):
    resp = client.post("/api/tracks/process", json={"url": URL})
    assert resp.status_code == 202
    # O TestClient roda o loop numa thread; consulta até o job terminar.
    for _ in range(200):
        status = client.get(f"/api/tracks/{VIDEO_ID}/status").json()
        if status["status"] in {"ready", "error"}:
            return status
        import time

        time.sleep(0.01)
    raise AssertionError("job não terminou")


def test_process_status_audio_cover_flow(client):
    status = _process_until_ready(client)
    assert status["status"] == "ready"
    assert status["metadata"]["video_id"] == VIDEO_ID

    again = client.post("/api/tracks/process", json={"url": URL})
    assert again.status_code == 200
    assert again.json()["cached"] is True

    audio = client.get(status["audio_url"])
    assert audio.status_code == 200
    assert audio.headers["content-type"] == "audio/wav"
    assert audio.headers["accept-ranges"] == "bytes"

    partial = client.get(status["audio_url"], headers={"Range": "bytes=0-9"})
    assert partial.status_code == 206
    assert partial.headers["content-range"].startswith("bytes 0-9/")
    assert partial.content == audio.content[:10]

    cover = client.get(status["cover_url"])
    assert cover.status_code == 200
    assert cover.headers["content-type"] == "image/jpeg"


def test_invalid_url_and_unknown_track(client):
    assert (
        client.post("/api/tracks/process", json={"url": "https://vimeo.com/1"}).status_code == 422
    )
    assert client.get("/api/tracks/aaaaaaaaaaa/status").status_code == 404
    assert client.get("/api/tracks/bad/status").status_code == 400
    assert client.get("/api/tracks/aaaaaaaaaaa/audio").status_code == 404
    assert client.get("/api/tracks/aaaaaaaaaaa/lyrics").status_code == 404


def test_manual_lyrics_put_get_delete(client):
    _process_until_ready(client)
    put = client.put(
        f"/api/tracks/{VIDEO_ID}/lyrics",
        json={"content": "[00:01.00]Oi\n[00:02.50]Tchau"},
    )
    assert put.status_code == 200
    body = put.json()
    assert body["source"] == "manual"
    assert body["synced"] is True
    assert [line["time_ms"] for line in body["lines"]] == [1000, 2500]

    got = client.get(f"/api/tracks/{VIDEO_ID}/lyrics").json()
    assert got == body

    assert client.delete(f"/api/tracks/{VIDEO_ID}/lyrics").status_code == 204
