from app.models import PlaybackReport
from app.services.playback import STALE_AFTER_S, PlaybackService


class FakeClock:
    def __init__(self) -> None:
        self.now = 100.0

    def __call__(self) -> float:
        return self.now


def test_nothing_playing_at_start(client):
    body = client.get("/api/playback").json()
    assert body["video_id"] is None
    assert body["playing"] is False
    assert body["live"] is False


def test_report_and_read_back(client):
    report = {"video_id": "abcdefghijk", "position_s": 12.5, "playing": False, "offset_ms": -300}
    assert client.put("/api/playback", json=report).status_code == 200
    body = client.get("/api/playback").json()
    assert body == {**report, "live": True}


def test_position_advances_while_playing():
    clock = FakeClock()
    service = PlaybackService(clock)
    service.report(PlaybackReport(video_id="abcdefghijk", position_s=10, playing=True))
    clock.now += 2.5
    state = service.current()
    assert state.position_s == 12.5
    assert state.playing and state.live


def test_position_frozen_when_paused():
    clock = FakeClock()
    service = PlaybackService(clock)
    service.report(PlaybackReport(video_id="abcdefghijk", position_s=10, playing=False))
    clock.now += 5
    assert service.current().position_s == 10


def test_stops_when_pc_goes_silent():
    clock = FakeClock()
    service = PlaybackService(clock)
    service.report(PlaybackReport(video_id="abcdefghijk", position_s=10, playing=True))
    clock.now += STALE_AFTER_S + 1
    state = service.current()
    assert state.live is False
    assert state.playing is False
    assert state.position_s == 10
