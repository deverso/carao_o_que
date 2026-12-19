"""Escolha automática da letra comparando as candidatas com a voz (MMS)."""

import asyncio

import httpx

from app.config import Settings
from app.models import TrackMetadata
from app.services.cache import TrackCache
from app.services.lyrics import LrclibClient, LyricsService
from tests.test_lyrics_options import RECORDS, handler

VID = "dQw4w9WgXcQ"
META = TrackMetadata(
    video_id=VID, title="Rick Astley - Never Gonna Give You Up", duration_s=212, source_url=""
)


class FakeVocals:
    def segments(self, video_id):
        return [(0, 300_000)]


class FakeAlignment:
    enabled = True

    def __init__(self, scores):
        self.scores = scores
        self.asked: list[int] = []

    def score_candidates(self, video_id, candidates):
        self.asked = list(candidates)
        return {rid: self.scores[rid] for rid in candidates}

    def cached(self, video_id, key):
        return None

    def start(self, *args, **kwargs):
        return None


def make(tmp_path, scores):
    settings = Settings(cache_dir=tmp_path, lrclib_base_url="https://lrclib.test")
    client = LrclibClient(settings, transport=httpx.MockTransport(handler))
    alignment = FakeAlignment(scores)
    service = LyricsService(TrackCache(tmp_path), client, FakeVocals(), alignment)  # type: ignore[arg-type]
    return service, alignment


def test_picks_the_synced_lyrics_that_best_match_the_voice(tmp_path):
    # Pela duração a 2 venceria; pela voz, a 4 bate melhor.
    service, alignment = make(tmp_path, {1: -9.0, 2: -5.0, 4: -1.5})
    asyncio.run(service.auto_choose(VID, META))

    assert sorted(alignment.asked) == [1, 2, 4]  # só as sincronizadas (a 3 é só texto)
    chosen = service._load_cached(VID)
    assert chosen.source_info.lrclib_id == 4
    assert chosen.source_info.chosen_by == "auto"
    assert chosen.source_info.match_score == -1.5

    options = asyncio.run(service.options(VID, META)).options
    assert [o.lrclib_id for o in options if o.best] == [4]
    assert {o.lrclib_id: o.match_score for o in options}[2] == -5.0


def test_choice_made_by_the_person_wins(tmp_path):
    service, alignment = make(tmp_path, {1: -9.0, 2: -5.0, 4: -1.5})
    asyncio.run(service.use_lrclib_record(VID, 1))
    asyncio.run(service.auto_choose(VID, META))
    assert alignment.asked == []
    assert service._load_cached(VID).source_info.lrclib_id == 1
    assert RECORDS[1]["id"] == 1
