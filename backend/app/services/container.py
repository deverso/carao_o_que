"""Montagem dos serviços. Os testes trocam downloader/separator por dublês."""

from __future__ import annotations

from dataclasses import dataclass

from app.config import Settings
from app.services.backgrounds import BackgroundFetcher, BackgroundService, YtDlpBackgroundFetcher
from app.services.cache import TrackCache
from app.services.jobs import JobManager
from app.services.loudness import LoudnessService
from app.services.lyrics import LrclibClient, LyricsService
from app.services.melody import MelodyService
from app.services.participants import ParticipantService
from app.services.playback import PlaybackService
from app.services.queue import QUEUE_FILE, QueueService
from app.services.scores import SCORES_FILE, ScoreService
from app.services.search import SearchService, YouTubeSearcher, YtDlpSearcher
from app.services.separator import DemucsSeparator, Separator
from app.services.vocal_activity import VocalActivityService
from app.services.voice import VoiceService
from app.services.word_alignment import WordAlignmentService
from app.services.youtube import Downloader, YtDlpDownloader


@dataclass
class Services:
    settings: Settings
    cache: TrackCache
    jobs: JobManager
    lyrics: LyricsService
    search: SearchService
    queue: QueueService
    participants: ParticipantService
    melody: MelodyService
    scores: ScoreService
    playback: PlaybackService
    loudness: LoudnessService
    voice: VoiceService
    backgrounds: BackgroundService


def build_services(
    settings: Settings,
    downloader: Downloader | None = None,
    separator: Separator | None = None,
    lrclib: LrclibClient | None = None,
    searcher: YouTubeSearcher | None = None,
    background_fetcher: BackgroundFetcher | None = None,
) -> Services:
    cache = TrackCache(settings.cache_dir)
    jobs = JobManager(
        settings,
        cache,
        downloader or YtDlpDownloader(),
        separator or DemucsSeparator(settings),
    )
    vocals = VocalActivityService(cache)
    alignment = WordAlignmentService(cache, vocals.vocals) if settings.word_alignment else None
    lyrics = LyricsService(cache, lrclib or LrclibClient(settings), vocals, alignment)
    search = SearchService(
        cache, searcher or YtDlpSearcher(), max_duration_s=settings.max_duration_s
    )
    jobs.on_ready.append(lyrics.auto_choose)  # escolhe a letra comparando com a voz
    loudness = LoudnessService(cache)
    jobs.on_ready.append(loudness.on_ready)  # mede o volume para nivelar as músicas
    melody = MelodyService(cache, vocals.vocals)
    jobs.on_ready.append(melody.on_ready)  # melodia da voz original, para a pontuação
    queue = QueueService(settings.cache_dir / QUEUE_FILE, jobs, lyrics.status)
    participants = ParticipantService(settings.resolved_participants_dir)
    playback = PlaybackService()
    return Services(
        settings=settings,
        cache=cache,
        jobs=jobs,
        lyrics=lyrics,
        search=search,
        queue=queue,
        playback=playback,
        loudness=loudness,
        participants=participants,
        melody=melody,
        scores=ScoreService(settings.cache_dir / SCORES_FILE, cache, participants),
        voice=VoiceService(playback.current, melody.cached, fake=settings.voice_fake),
        backgrounds=BackgroundService(
            settings.resolved_backgrounds_dir,
            settings.background_playlist_url,
            settings.background_exclude,
            background_fetcher or YtDlpBackgroundFetcher(),
        ),
    )
