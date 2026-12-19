from __future__ import annotations

import base64

from tests.conftest import URL, VIDEO_ID

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


def data_url(data: bytes, media: str = "image/jpeg") -> str:
    return f"data:{media};base64,{base64.b64encode(data).decode()}"


JPEG_URL = data_url(JPEG)


def _create(client, name="  Ana   Maria ", photo=JPEG_URL):
    resp = client.post("/api/participants", json={"name": name, "photo": photo})
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_create_get_and_photo(client, settings):
    p = _create(client)
    assert p["name"] == "Ana Maria"
    assert len(p["id"]) == 12
    assert p["photo_url"].startswith(f"/api/participants/{p['id']}/photo")

    assert client.get(f"/api/participants/{p['id']}").json() == p
    photo = client.get(p["photo_url"])
    assert photo.status_code == 200
    assert photo.headers["content-type"] == "image/jpeg"
    assert photo.content == JPEG

    # Guardado em participants/ ao lado do cache.
    base = settings.cache_dir.parent / "participants" / p["id"]
    assert (base / "profile.json").is_file()
    assert (base / "photo.jpg").read_bytes() == JPEG
    assert [x["id"] for x in client.get("/api/participants").json()] == [p["id"]]


def test_update_name_and_replace_photo(client, settings):
    p = _create(client)
    resp = client.put(
        f"/api/participants/{p['id']}", json={"name": "Ana", "photo": data_url(PNG, "image/png")}
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["name"] == "Ana"
    assert body["created_at"] == p["created_at"]
    photo = client.get(body["photo_url"])
    assert photo.headers["content-type"] == "image/png"
    base = settings.cache_dir.parent / "participants" / p["id"]
    assert not (base / "photo.jpg").exists()


def test_without_photo(client):
    p = _create(client, photo=None)
    assert p["photo_url"] is None
    assert client.get(f"/api/participants/{p['id']}/photo").status_code == 404


def test_rejects_bad_input(client):
    post = lambda body: client.post("/api/participants", json=body).status_code  # noqa: E731
    assert post({"name": "", "photo": data_url(JPEG)}) == 422
    assert post({"name": "   ", "photo": data_url(JPEG)}) == 422
    assert post({"name": "x" * 41}) == 422
    assert post({"name": "Ana", "photo": data_url(b"GIF89a....", "image/gif")}) == 422
    # Diz que é JPEG mas não é.
    assert post({"name": "Ana", "photo": data_url(b"<svg></svg>")}) == 422
    assert post({"name": "Ana", "photo": "data:image/jpeg;base64,@@@"}) == 422
    big = b"\xff\xd8\xff" + b"\x00" * (2 * 1024 * 1024)
    assert post({"name": "Ana", "photo": data_url(big)}) == 422
    assert client.get("/api/participants").json() == []


def test_unknown_or_malicious_ids(client):
    assert client.get("/api/participants/aaaaaaaaaaaa").status_code == 404
    assert client.get("/api/participants/..%2F..%2Fetc").status_code == 404
    assert client.put("/api/participants/zzz", json={"name": "x"}).status_code == 404


def test_queue_remembers_who_asked(client):
    p = _create(client)
    resp = client.post("/api/queue", json={"url": URL, "participant_id": p["id"]})
    assert resp.status_code == 201
    assert resp.json()["participant_id"] == p["id"]
    items = client.get("/api/queue").json()["items"]
    assert items[0]["video_id"] == VIDEO_ID
    assert items[0]["participant_id"] == p["id"]


def test_queue_ignores_unknown_participant(client):
    resp = client.post("/api/queue", json={"url": URL, "participant_id": "abcdefabcdef"})
    assert resp.status_code == 201
    assert resp.json()["participant_id"] is None
    bad = client.post("/api/queue", json={"url": URL, "participant_id": "../x"})
    assert bad.status_code == 422
