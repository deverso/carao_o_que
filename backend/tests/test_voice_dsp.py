from __future__ import annotations

import math
import time

import numpy as np
import pytest

from app.voice.dsp import (
    AutoLevel,
    Compressor,
    Echo,
    Reverb,
    SoftTune,
    VoiceChain,
    VoiceParams,
    hz_to_midi,
    target_note,
    yin,
)

SR = 48000
BLOCK = 256


def sine(hz: float, seconds: float, amp: float = 0.3, start: int = 0) -> np.ndarray:
    n = np.arange(start, start + int(SR * seconds))
    return (amp * np.sin(2 * np.pi * hz * n / SR)).astype(np.float32)


def blocks(signal: np.ndarray, size: int = BLOCK):
    for i in range(0, len(signal) - size + 1, size):
        yield signal[i : i + size]


def measured_hz(signal: np.ndarray) -> float:
    tail = signal[-8192:]
    neg = np.nonzero((tail[:-1] < 0) & (tail[1:] >= 0))[0]
    xs = neg + (-tail[neg]) / (tail[neg + 1] - tail[neg])
    return (len(xs) - 1) / ((xs[-1] - xs[0]) / SR)


def test_yin_finds_pitch():
    assert yin(sine(220, 0.05)[::2], SR / 2) == pytest.approx(220, rel=0.01)
    assert yin(np.random.default_rng(1).normal(size=2048).astype(np.float32), SR / 2) is None


def test_target_note_matches_browser():
    assert target_note(69.4, 57.2) == 69
    assert target_note(69.4, 71) == 71
    assert target_note(69.4, None) == 69
    assert target_note(69.4, 74) == 69


def run_tune(strength: float, reference: float | None = None, hz: float = 452.0) -> SoftTune:
    tune = SoftTune(SR)
    tune.strength = strength
    tune.reference = reference
    out = np.concatenate([tune.process(b, True) for b in blocks(sine(hz, 1.2))])
    tune.out = out  # type: ignore[attr-defined]
    return tune


def test_soft_tune_corrects_part_of_the_way():
    tune = run_tune(0.4)
    sung = hz_to_midi(452)
    assert tune.detected == pytest.approx(sung, abs=0.05)
    assert tune.shift == pytest.approx((69 - sung) * 0.4, abs=0.03)
    assert hz_to_midi(measured_hz(tune.out)) == pytest.approx(sung + tune.shift, abs=0.03)


def test_soft_tune_full_strength_reaches_note():
    assert measured_hz(run_tune(1.0).out) == pytest.approx(440, abs=1)


def test_soft_tune_pulls_to_reference():
    tune = run_tune(0.5, reference=71)
    assert tune.shift == pytest.approx((71 - hz_to_midi(452)) * 0.5, abs=0.05)


def test_soft_tune_disabled_passes_through_and_still_detects():
    tune = SoftTune(SR)
    x = sine(452, 0.5)
    out = np.concatenate([tune.process(b, False) for b in blocks(x)])
    assert np.array_equal(out, x[: len(out)])
    assert tune.detected == pytest.approx(hz_to_midi(452), abs=0.05)


def test_compressor_reduces_loud_and_keeps_quiet():
    comp = Compressor(SR)
    loud = np.concatenate([comp.process(b) for b in blocks(sine(300, 1, amp=0.9))])
    assert np.max(np.abs(loud[-2048:])) < 0.5
    comp = Compressor(SR)
    quiet = np.concatenate([comp.process(b) for b in blocks(sine(300, 1, amp=0.02))])
    assert np.max(np.abs(quiet[-2048:])) == pytest.approx(0.02, rel=0.05)


def test_auto_level_moves_voice_to_target():
    auto = AutoLevel(SR)
    out = np.concatenate([auto.process(b, -20.0) for b in blocks(sine(300, 12, amp=0.02))])
    rms_db = 10 * math.log10(float(np.mean(out[-4800:] ** 2)))
    assert rms_db == pytest.approx(-20, abs=1.5)
    # Sem alvo, ganho volta a 1.
    auto2 = AutoLevel(SR)
    flat = np.concatenate([auto2.process(b, None) for b in blocks(sine(300, 0.5, amp=0.02))])
    assert np.max(np.abs(flat)) == pytest.approx(0.02, rel=0.02)


def test_echo_repeats_after_delay():
    echo = Echo(SR)
    impulse = np.zeros(SR // 2, dtype=np.float32)
    impulse[0] = 1
    out = np.concatenate([echo.process(b, 0.1, 0.5) for b in blocks(impulse)])
    peaks = np.nonzero(out > 0.1)[0]
    assert peaks[0] == 4800
    assert out[9600] == pytest.approx(0.5)


def test_reverb_matches_direct_convolution():
    rev = Reverb(SR, BLOCK)
    rev.set_decay(0.05)
    x = np.random.default_rng(3).normal(size=BLOCK * 20).astype(np.float32) * 0.1
    out = np.concatenate([rev.process(b) for b in blocks(x)])
    from app.voice.dsp import impulse as make_ir

    ir = make_ir(SR, 0.05)
    ir = ir / math.sqrt(float(np.sum(ir * ir))) * 0.5
    direct = np.convolve(x, ir)[: len(out)]
    assert np.allclose(out, direct, atol=1e-4)


def test_chain_is_fast_enough_for_real_time():
    params = VoiceParams(
        reverb=0.38,
        reverb_decay=2.8,
        echo=0.22,
        echo_delay=0.28,
        echo_feedback=0.32,
        auto_target_db=-20,
        tune=True,
    )
    chain = VoiceChain(SR, BLOCK, params)
    x = sine(220, 2.0)
    start = time.perf_counter()
    for b in blocks(x):
        out = chain.process(b)
        assert out.shape == (BLOCK,)
    elapsed = time.perf_counter() - start
    # Precisa caber com folga no tempo real (2 s de áudio).
    assert elapsed < 2.0 * 0.5
    assert chain.note == pytest.approx(hz_to_midi(220), abs=0.1)
    assert chain.latency_s == pytest.approx(0.01065, abs=0.001)


def test_ring_keeps_target_between_devices() -> None:
    from app.voice.engine import Ring

    ring = Ring(4096, target=256)
    assert not ring.read(128).any()  # ainda juntando o buffer
    ring.write(np.ones(300, dtype=np.float32))
    assert ring.read(128).all()
    # Mic mais rápido que o fone: o excesso é descartado e o atraso volta ao alvo.
    ring.write(np.ones(1000, dtype=np.float32))
    assert ring.fill == 256 and ring.dropped > 0
    # Fone mais rápido: corta, conta e espera encher de novo.
    ring.read(512)
    assert ring.underruns == 1 and ring.priming


def test_input_gains_mix_each_channel() -> None:
    from app.voice.engine import Engine, input_gains

    assert input_gains(None, 2).tolist() == [1.0, 1.0]
    gains = input_gains([{"on": True, "gain_db": 6.0}, {"on": False, "gain_db": 0.0}], 2)
    assert gains[0] == pytest.approx(1.995, abs=0.01) and gains[1] == 0.0
    # Aparelho de 1 canal: a configuração da entrada 2 sobra.
    assert input_gains([{"on": True, "gain_db": 0.0}, {"on": True, "gain_db": 0.0}], 1).shape == (
        1,
    )

    engine = Engine({"params": {"inputs": [{"on": True}, {"on": False}]}})
    engine._set_channels(2)
    frames = np.zeros((256, 2), dtype=np.float32)
    frames[:, 0] = 0.5
    frames[:, 1] = 0.25
    mono = engine._mix(frames)
    assert np.allclose(mono, 0.5)  # só o Mic 1, sem ser dividido pela média
    assert engine.input_levels() == pytest.approx([-6.0, -12.0], abs=0.1)
    assert engine.input_levels() == [-100.0, -100.0]  # recomeça a medir a cada leitura
