import string
import threading

import numpy as np

from app.models import LyricLine, Lyrics, LyricsSource, TrackMetadata
from app.services.cache import TrackCache
from app.services.lyrics import LrclibClient, LyricsService
from app.services.vocal_activity import SAMPLE_RATE
from app.services.word_alignment import (
    LineSpec,
    WordAlignmentService,
    align_full,
    align_line,
    ctc_viterbi,
    lyrics_key,
    tokenize_word,
)
from app.services.youtube import canonical_url

VID = "dQw4w9WgXcQ"
VOCAB = {"<blank>": 0, **{c: i + 1 for i, c in enumerate(string.ascii_lowercase)}, "'": 27}
FRAME = 320  # amostras por frame (20 ms)


class FakeAligner:
    """Lê o token "cantado" codificado na amplitude de cada frame do áudio."""

    vocab = VOCAB
    blank = 0
    frame_ms = 20.0

    def log_probs(self, samples):
        frames = len(samples) // FRAME
        ids = np.rint(samples[: frames * FRAME].reshape(frames, FRAME).mean(axis=1) * 100)
        lp = np.full((frames, len(VOCAB)), np.log(0.01 / len(VOCAB)), dtype=np.float32)
        lp[np.arange(frames), ids.astype(int)] = np.log(0.9)
        return lp


def render(script, total_ms):
    """script: [(início_ms, palavra)]; cada letra dura 60 ms (3 frames)."""
    samples = np.zeros(total_ms * SAMPLE_RATE // 1000, dtype=np.float32)
    for start, word in script:
        t = start
        for ch in word:
            a, b = t * SAMPLE_RATE // 1000, (t + 60) * SAMPLE_RATE // 1000
            samples[a:b] = VOCAB[ch] / 100
            t += 60
    return samples


def test_tokenize_strips_accents_and_unknown_chars():
    assert tokenize_word("Remédio,", VOCAB) == [VOCAB[c] for c in "remedio"]
    assert tokenize_word("ação", VOCAB) == [VOCAB[c] for c in "acao"]
    assert tokenize_word("...", VOCAB) == []


def test_ctc_viterbi_finds_tokens_and_handles_repeats():
    lp = np.full((10, 4), -10.0, dtype=np.float32)
    seq = [0, 1, 1, 0, 2, 0, 2, 2, 0, 0]  # "a", "b", "b" com blank entre os b
    lp[np.arange(10), seq] = -0.1
    path = ctc_viterbi(lp, [1, 2, 2], blank=0)
    assert path.tolist() == [-1, 0, 0, -1, 1, -1, 2, 2, -1, -1]
    assert ctc_viterbi(lp[:2], [1, 2, 2], blank=0) is None  # curto demais


def test_ctc_viterbi_handles_long_lyrics():
    # Letra inteira colada sem tempos: milhares de estados. O caminho de volta estourava int8.
    targets = [1 + (i % 3) for i in range(300)]  # 601 estados, sem tokens repetidos seguidos
    seq = [t for tok in targets for t in (0, tok)] + [0]
    lp = np.full((len(seq), 4), -10.0, dtype=np.float32)
    lp[np.arange(len(seq)), seq] = -0.1
    path = ctc_viterbi(lp, targets, blank=0)
    assert path is not None
    assert [int(k) for k in path if k >= 0] == list(range(300))


def test_align_line_finds_words_even_if_lrc_time_is_off():
    # Voz canta "doente de amor" a partir de 31,0 s; LRC diz 14,25 s; offset −15,75 s
    # (esperado 30,0 s): o alinhamento acha o tempo real dentro da janela.
    script = [(31_000, "doente"), (31_500, "de"), (31_700, "amor")]
    audio = render(script, 40_000)
    words = align_line(audio, LineSpec("Doente de amor", 14_250, 16_200), -15_750, FakeAligner())
    assert [w.text for w in words] == ["Doente", "de", "amor"]
    # Escala do áudio = LRC − offset.
    real = [(w.start_ms + 15_750, w.end_ms + 15_750) for w in words]
    assert real == [(31_000, 31_360), (31_500, 31_620), (31_700, 31_940)]


def test_overrunning_line_does_not_push_the_next_ones_late():
    # A linha 1 do LRC tem uma palavra a mais ("tres") que na voz é o começo da linha 2.
    # O alinhador estica a linha 1 até ali; antes, o piso empurrava a linha 2 para a próxima
    # vez que "tres" aparecia (3 s depois) e todas as seguintes atrasavam junto.
    script = [(10_000, "um"), (10_400, "dois"), (11_000, "tres"), (14_000, "tres")]
    audio = render(script, 20_000)
    lines = [
        LineSpec("um dois tres", 10_000, 11_000),
        LineSpec("tres", 11_000, 14_000),
        LineSpec("tres", 14_000, None),
    ]
    aligned = WordAlignmentService.align(audio, lines, 0, FakeAligner())
    assert aligned[1] is not None and aligned[1][0].start_ms == 11_000
    assert aligned[2] is not None and aligned[2][0].start_ms == 14_000


def test_line_aligned_far_from_lrc_falls_back_to_estimate():
    # O texto só aparece 3 s depois do tempo do LRC: é outra linha, não esta.
    audio = render([(13_000, "amor")], 20_000)
    lines = [LineSpec("amor", 10_000, 16_000)]
    assert WordAlignmentService.align(audio, lines, 0, FakeAligner()) == [None]


def test_service_runs_in_background_and_caches(tmp_path):
    cache = TrackCache(tmp_path)
    audio = render([(1_000, "oi"), (1_300, "tchau"), (3_000, "ola")], 6_000)
    done = threading.Event()

    class Recording(FakeAligner):
        def log_probs(self, samples):
            done.set()
            return super().log_probs(samples)

    svc = WordAlignmentService(cache, lambda vid: audio, aligner_factory=Recording)
    svc.enabled = True
    lines = [LineSpec("oi tchau", 1_000, 3_000), LineSpec("ola", 3_000, None)]
    assert svc.start(VID, lines, 0) == "aligning"
    for _ in range(200):
        if (
            svc.status(
                VID, __import__("app.services.word_alignment", fromlist=["x"]).lyrics_key(lines, 0)
            )
            == "aligned"
        ):
            break
        threading.Event().wait(0.01)
    result = svc.cached(VID, lyrics_key(lines, 0))
    assert result is not None
    assert [w.text for w in result[0]] == ["oi", "tchau"]
    assert result[0][1].start_ms == 1_300
    assert result[1][0].start_ms == 3_000
    assert svc.start(VID, lines, 0) == "aligned"  # não refaz


async def test_lyrics_use_alignment_when_ready_and_estimate_meanwhile(tmp_path):
    cache = TrackCache(tmp_path)
    cache.ensure_dir(VID)
    (cache.dir_for(VID) / "instrumental.wav").write_bytes(b"x")
    cache.save(TrackMetadata(video_id=VID, title="A - B", source_url=canonical_url(VID)))

    audio = render([(2_000, "oi"), (2_400, "tchau"), (5_200, "ola")], 8_000)

    class Vocals:
        def segments(self, vid):
            return [(2_000, 2_800), (5_200, 5_400)]

    gate = threading.Event()

    class Slow(FakeAligner):
        def __init__(self):
            gate.wait(5)

    align = WordAlignmentService(cache, lambda vid: audio, aligner_factory=Slow)
    align.enabled = True
    svc = LyricsService(cache, LrclibClient.__new__(LrclibClient), Vocals(), align)
    lyrics = Lyrics(
        video_id=VID,
        source=LyricsSource.manual,
        synced=True,
        lines=[LyricLine(time_ms=1_500, text="oi tchau"), LyricLine(time_ms=5_000, text="ola")],
    )

    first = await svc.with_auto_offset(lyrics)
    assert first.word_timing == "aligning"
    assert first.lines[0].words  # estimativa enquanto isso

    gate.set()
    for _ in range(300):
        again = await svc.with_auto_offset(lyrics)
        if again.word_timing == "aligned":
            break
        threading.Event().wait(0.01)
    assert again.word_timing == "aligned"
    assert [w.start_ms for w in again.lines[0].words] == [2_000, 2_400]
    assert again.lines[0].time_ms == 1_700  # acende 300 ms antes da primeira palavra


def test_align_full_plain_text_over_whole_track():
    audio = render([(5_000, "oi"), (5_300, "tchau"), (20_000, "ola"), (20_400, "mundo")], 30_000)
    result = align_full(audio, ["Oi tchau", "", "Olá mundo!"], FakeAligner())
    assert result[1] is None  # linha vazia
    assert [(w.text, w.start_ms) for w in result[0]] == [("Oi", 5_000), ("tchau", 5_300)]
    assert [(w.text, w.start_ms) for w in result[2]] == [("Olá", 20_000), ("mundo!", 20_400)]


async def test_plain_lyrics_become_synced_after_alignment(tmp_path):
    cache = TrackCache(tmp_path)
    cache.ensure_dir(VID)
    (cache.dir_for(VID) / "instrumental.wav").write_bytes(b"x")
    cache.save(TrackMetadata(video_id=VID, title="A - B", source_url=canonical_url(VID)))
    audio = render([(3_000, "oi"), (3_300, "tchau"), (9_000, "ola")], 12_000)

    class Vocals:
        def segments(self, vid):
            return [(3_000, 3_700), (9_000, 9_200)]

    align = WordAlignmentService(cache, lambda vid: audio, aligner_factory=FakeAligner)
    align.enabled = True
    svc = LyricsService(cache, LrclibClient.__new__(LrclibClient), Vocals(), align)

    first = await svc.save_manual(VID, "oi tchau\n\nola", "text")
    assert not first.synced
    assert first.word_timing == "aligning"

    for _ in range(300):
        again = await svc.with_auto_offset(first)
        if again.word_timing == "aligned":
            break
        threading.Event().wait(0.01)
    assert again.synced
    assert [line.time_ms for line in again.lines] == [2_700, 2_700, 8_700]
    assert [w.start_ms for w in again.lines[0].words] == [3_000, 3_300]


def test_match_score_prefers_the_lyrics_that_are_sung():
    from app.services.word_alignment import match_score

    sung = [(1000, "hello"), (3000, "world"), (5000, "again")]
    samples = render(sung, 8000)
    right = [LineSpec(w, t, t + 2000) for t, w in sung]
    wrong = [
        LineSpec(w, t, t + 2000) for t, w in [(1000, "pizza"), (3000, "zebra"), (5000, "quiz")]
    ]
    good = match_score(samples, right, 0, FakeAligner())
    bad = match_score(samples, wrong, 0, FakeAligner())
    assert good > -1
    assert bad < good - 3


def _plain_setup(tmp_path, vocals_loader, aligner_factory=FakeAligner):
    cache = TrackCache(tmp_path)
    cache.ensure_dir(VID)
    (cache.dir_for(VID) / "instrumental.wav").write_bytes(b"x")
    meta = TrackMetadata(video_id=VID, title="A - B", source_url=canonical_url(VID))
    cache.save(meta)

    class Vocals:
        def segments(self, vid):
            return [(3_000, 3_700), (9_000, 9_200)]

    align = WordAlignmentService(cache, vocals_loader, aligner_factory=aligner_factory)
    align.enabled = True
    return LyricsService(cache, LrclibClient.__new__(LrclibClient), Vocals(), align), meta


def _wait_status(svc, meta, until):
    status = None
    for _ in range(300):
        status = svc.status(VID, meta)
        if status in until:
            return status
        threading.Event().wait(0.01)
    return status


async def test_pasted_plain_lyrics_stay_aligning_in_queue_until_ready(tmp_path):
    # A fila só libera a letra colada sem tempos quando o alinhamento termina.
    audio = render([(3_000, "oi"), (3_300, "tchau"), (9_000, "ola")], 12_000)
    gate = threading.Event()

    class Slow(FakeAligner):
        def __init__(self):
            gate.wait(5)

    svc, meta = _plain_setup(tmp_path, lambda vid: audio, Slow)
    await svc.save_manual(VID, "oi tchau\n\nola", "text")
    assert svc.status(VID, meta) == "aligning"  # alinha em segundo plano, sem esperar
    gate.set()
    assert _wait_status(svc, meta, {"found", "align_failed"}) == "found"
    lyrics = await svc.get(VID, meta)
    assert lyrics.synced and lyrics.word_timing == "aligned"


async def test_failed_alignment_keeps_track_out_of_queue(tmp_path):
    svc, meta = _plain_setup(tmp_path, lambda vid: None)  # sem faixa de voz: falha
    await svc.save_manual(VID, "oi tchau\n\nola", "text")
    assert _wait_status(svc, meta, {"found", "align_failed"}) == "align_failed"


async def test_synced_lyrics_do_not_wait_for_alignment(tmp_path):
    svc, meta = _plain_setup(tmp_path, lambda vid: None)
    await svc.save_manual(VID, "[00:03.00]oi tchau\n[00:09.00]ola", "auto")
    assert svc.status(VID, meta) == "found"
