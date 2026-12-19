import asyncio
import threading

import pytest

from app.models import JobStatus
from app.services.jobs import InvalidTransition, Job
from tests.conftest import URL, VIDEO_ID


def test_happy_path_transitions():
    job = Job(video_id=VIDEO_ID)
    job.transition(JobStatus.downloading)
    job.transition(JobStatus.separating)
    job.transition(JobStatus.ready)
    assert job.history == [
        JobStatus.queued,
        JobStatus.downloading,
        JobStatus.separating,
        JobStatus.ready,
    ]
    assert job.progress == 1.0


@pytest.mark.parametrize(
    ("path", "bad"),
    [
        ([], JobStatus.separating),
        ([], JobStatus.ready),
        ([JobStatus.downloading], JobStatus.ready),
        ([JobStatus.downloading, JobStatus.separating, JobStatus.ready], JobStatus.error),
        ([JobStatus.downloading, JobStatus.separating, JobStatus.ready], JobStatus.queued),
    ],
)
def test_invalid_transitions_raise(path, bad):
    job = Job(video_id=VIDEO_ID)
    for step in path:
        job.transition(step)
    with pytest.raises(InvalidTransition):
        job.transition(bad)


def test_error_can_be_retried_and_clears_error():
    job = Job(video_id=VIDEO_ID)
    job.fail("boom")
    assert job.status == JobStatus.error
    assert job.error == "boom"
    job.transition(JobStatus.queued)
    assert job.error is None


async def test_intermediate_states_are_observable(services, downloader):
    downloader.gate = threading.Event()
    services.jobs.submit(URL)

    for _ in range(100):
        status = services.jobs.status(VIDEO_ID)
        if status.status == JobStatus.downloading and status.progress == 0.5:
            break
        await asyncio.sleep(0.01)
    assert status.status == JobStatus.downloading
    assert status.metadata is not None
    assert status.metadata.channel == "Rick Astley"

    downloader.gate.set()
    await services.jobs.wait(VIDEO_ID)
    job = services.jobs.jobs[VIDEO_ID]
    assert job.history == [
        JobStatus.queued,
        JobStatus.downloading,
        JobStatus.separating,
        JobStatus.ready,
    ]


async def test_download_failure_goes_to_error(services, downloader, separator):
    downloader.fail_with = RuntimeError("HTTP Error 403")
    services.jobs.submit(URL)
    await services.jobs.wait(VIDEO_ID)

    status = services.jobs.status(VIDEO_ID)
    assert status.status == JobStatus.error
    assert "403" in status.error
    assert separator.calls == 0
    assert not services.cache.is_ready(VIDEO_ID)
    assert services.jobs.jobs[VIDEO_ID].history[-2:] == [JobStatus.downloading, JobStatus.error]


async def test_separation_failure_goes_to_error_then_retry_succeeds(services, separator):
    separator.fail_with = RuntimeError("Demucs não está instalado")
    services.jobs.submit(URL)
    await services.jobs.wait(VIDEO_ID)
    assert services.jobs.status(VIDEO_ID).status == JobStatus.error
    assert services.jobs.jobs[VIDEO_ID].history[-2:] == [JobStatus.separating, JobStatus.error]

    separator.fail_with = None
    status, created = services.jobs.submit(URL)
    assert created
    assert status.status == JobStatus.queued
    await services.jobs.wait(VIDEO_ID)
    assert services.jobs.status(VIDEO_ID).status == JobStatus.ready


async def test_too_long_video_is_rejected(services, downloader):
    downloader.duration_s = 3 * 60 * 60
    services.jobs.submit(URL)
    await services.jobs.wait(VIDEO_ID)
    status = services.jobs.status(VIDEO_ID)
    assert status.status == JobStatus.error
    assert "muito longo" in status.error
    assert downloader.download_calls == 0


async def test_ready_hooks_run_in_background(services):
    called = asyncio.Event()
    seen = []

    async def hook(video_id, meta):
        seen.append((video_id, meta.video_id))
        called.set()

    services.jobs.on_ready.append(hook)
    services.jobs.submit(URL)
    await services.jobs.wait(VIDEO_ID)
    await asyncio.wait_for(called.wait(), 2)
    assert seen == [(VIDEO_ID, VIDEO_ID)]
