from app.models import JobStatus
from app.services.cache import TrackCache
from tests.conftest import URL, VIDEO_ID


async def test_cache_miss_downloads_and_separates(services, downloader, separator):
    status, created = services.jobs.submit(URL)
    assert created
    assert status.status == JobStatus.queued
    assert not status.cached

    await services.jobs.wait(VIDEO_ID)

    final = services.jobs.status(VIDEO_ID)
    assert final.status == JobStatus.ready
    assert downloader.download_calls == 1
    assert separator.calls == 1
    assert services.cache.instrumental_path(VIDEO_ID).is_file()
    assert services.cache.is_ready(VIDEO_ID)


async def test_cache_hit_returns_immediately_without_work(services, downloader, separator):
    services.jobs.submit(URL)
    await services.jobs.wait(VIDEO_ID)

    status, created = services.jobs.submit(f"https://youtu.be/{VIDEO_ID}")
    assert not created
    assert status.status == JobStatus.ready
    assert status.cached
    assert status.audio_url == f"/api/tracks/{VIDEO_ID}/audio"
    assert downloader.download_calls == 1
    assert separator.calls == 1


async def test_cache_survives_restart(settings, services, downloader, separator):
    services.jobs.submit(URL)
    await services.jobs.wait(VIDEO_ID)

    # Nova instância de serviços sobre o mesmo diretório (simula reiniciar o backend).
    from app.services.container import build_services

    fresh = build_services(settings, downloader=downloader, separator=separator)
    status, created = fresh.jobs.submit(URL)
    assert not created
    assert status.cached
    assert downloader.download_calls == 1


def test_partial_dir_is_not_a_hit_and_is_cleaned(tmp_path):
    cache = TrackCache(tmp_path)
    base = cache.ensure_dir(VIDEO_ID)
    (base / "source.webm.part").write_bytes(b"x")
    (base / "lyrics.manual.txt").write_text("minha letra", encoding="utf-8")
    # instrumental sem track.json = processamento interrompido
    (base / "instrumental.wav").write_bytes(b"x")

    assert not cache.is_ready(VIDEO_ID)
    assert cache.load(VIDEO_ID) is None

    cache.clear_partial(VIDEO_ID)
    assert sorted(p.name for p in base.iterdir()) == ["lyrics.manual.txt"]


async def test_ready_track_missing_instrumental_is_prepared_again(services, separator):
    status, _ = services.jobs.submit(URL)
    await services.jobs.wait(VIDEO_ID)
    services.cache.instrumental_path(VIDEO_ID).unlink()

    assert not services.cache.is_ready(VIDEO_ID)
    assert services.cache.load(VIDEO_ID) is None
    services.jobs.submit(URL)
    await services.jobs.wait(VIDEO_ID)
    assert separator.calls == 2
    assert services.cache.is_ready(VIDEO_ID)


async def test_duplicate_submit_while_running_does_not_start_second_job(services, downloader):
    import threading

    downloader.gate = threading.Event()
    _, first = services.jobs.submit(URL)
    _, second = services.jobs.submit(URL)
    downloader.gate.set()
    await services.jobs.wait(VIDEO_ID)

    assert first and not second
    assert downloader.download_calls == 1
