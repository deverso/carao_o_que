from __future__ import annotations

from app.models import TrackMetadata
from tests.conftest import VIDEO_ID
from tests.test_participants import _create


def _ready(services) -> None:
    services.cache.ensure_dir(VIDEO_ID)
    (services.cache.dir_for(VIDEO_ID) / "instrumental.wav").write_bytes(b"x")
    services.cache.save(TrackMetadata(video_id=VIDEO_ID, title="Boate Azul", source_url="u"))


def _score(client, score, participant=None):
    body = {"video_id": VIDEO_ID, "score": score, "participant_id": participant}
    resp = client.post("/api/scores", json=body)
    assert resp.status_code == 201
    return resp.json()


def test_ranking_keeps_best_score_per_participant(client, services) -> None:
    _ready(services)
    ana = _create(client, name="Ana")["id"]
    bia = _create(client, name="Bia")["id"]

    first = _score(client, 70, ana)
    assert first["position"] == 1
    assert first["entry"]["title"] == "Boate Azul"
    _score(client, 85, bia)
    again = _score(client, 60, ana)  # pior que a primeira: Ana continua com 70
    assert again["position"] == 2
    anon = _score(client, 40)
    assert anon["position"] == 3

    ranking = client.get("/api/scores").json()
    assert [(r["name"], r["score"], r["position"]) for r in ranking] == [
        ("Bia", 85, 1),
        ("Ana", 70, 2),
        ("Sem nome", 40, 3),
    ]
    assert ranking[0]["photo_url"]


def test_ties_share_position_and_survive_restart(client, services) -> None:
    _ready(services)
    _score(client, 80)
    tie = _score(client, 80)
    assert tie["position"] == 1
    assert [r["position"] for r in tie["ranking"]] == [1, 1]

    from app.services.scores import ScoreService

    reloaded = ScoreService(services.scores.path, services.cache, services.participants)
    assert len(reloaded.ranking()) == 2

    assert client.delete("/api/scores").status_code == 204
    assert client.get("/api/scores").json() == []


def test_rejects_invalid_score(client) -> None:
    resp = client.post("/api/scores", json={"video_id": VIDEO_ID, "score": 101})
    assert resp.status_code == 422
