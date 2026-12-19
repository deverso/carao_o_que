"""Cadeia da voz em numpy, processada em blocos (o mesmo caminho do navegador):

    mic → corte de graves → compressor → [afinação suave] → nível automático → ajuste ─┬→ saída
                       ↘ detector de nota (voz original: pontuação)                    ├→ reverb ┘
                                                                                        └→ eco ⟲ ┘

Tudo vetorizado por bloco, para caber no callback de áudio do Python:
- Compressor e nível automático calculam o ganho por bloco e interpolam dentro dele.
- Afinação: YIN (por FFT) a cada ~10 ms e duas cabeças de leitura numa linha de atraso,
  igual ao AudioWorklet do navegador (mic/tune/core.ts).
- Reverb: convolução particionada (FFT) com a mesma resposta sintética do navegador.
- Eco: linha de atraso com realimentação (o atraso é sempre maior que o bloco).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np

# ---------------------------------------------------------------- configuração


@dataclass
class VoiceParams:
    """O que a UI controla (espelha MicSettings + preset do navegador)."""

    compressor: bool = True
    # Alvo de loudness da voz (dBFS RMS); None desliga o nível automático.
    auto_target_db: float | None = None
    trim_db: float = 0.0
    reverb: float = 0.18
    reverb_decay: float = 1.2
    echo: float = 0.0
    echo_delay: float = 0.1
    echo_feedback: float = 0.0
    tune: bool = True
    tune_strength: float = 0.4
    tune_retune_ms: float = 120.0


def db_to_gain(db: float) -> float:
    return float(10 ** (db / 20))


def hz_to_midi(hz: float) -> float:
    return 69 + 12 * math.log2(hz / 440)


# ---------------------------------------------------------------- corte de graves


class Highpass:
    """Biquad passa-altas (RBJ), 90 Hz. Loop curto em Python: ~0,2 ms por bloco de 256."""

    def __init__(self, sample_rate: int, freq: float = 90.0, q: float = 0.707) -> None:
        w0 = 2 * math.pi * freq / sample_rate
        alpha = math.sin(w0) / (2 * q)
        cos = math.cos(w0)
        a0 = 1 + alpha
        self.b0 = (1 + cos) / 2 / a0
        self.b1 = -(1 + cos) / a0
        self.b2 = (1 + cos) / 2 / a0
        self.a1 = -2 * cos / a0
        self.a2 = (1 - alpha) / a0
        self.x1 = self.x2 = self.y1 = self.y2 = 0.0

    def process(self, x: np.ndarray) -> np.ndarray:
        b0, b1, b2, a1, a2 = self.b0, self.b1, self.b2, self.a1, self.a2
        x1, x2, y1, y2 = self.x1, self.x2, self.y1, self.y2
        out = np.empty_like(x)
        for i, v in enumerate(x.tolist()):
            y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
            x2, x1 = x1, v
            y2, y1 = y1, y
            out[i] = y
        self.x1, self.x2, self.y1, self.y2 = x1, x2, y1, y2
        return out


# ---------------------------------------------------------------- dinâmica


class Compressor:
    """Compressor por bloco (limiar -24 dB, razão 4, joelho 12 dB), como o do navegador."""

    def __init__(self, sample_rate: int, threshold=-24.0, ratio=4.0, knee=12.0) -> None:
        self.sample_rate = sample_rate
        self.threshold = threshold
        self.ratio = ratio
        self.knee = knee
        self.env_db = -100.0
        self.gain = 1.0

    def _reduction(self, level_db: float) -> float:
        over = level_db - self.threshold
        if over <= -self.knee / 2:
            return 0.0
        if over >= self.knee / 2:
            return over * (1 - 1 / self.ratio)
        x = over + self.knee / 2
        return (1 - 1 / self.ratio) * x * x / (2 * self.knee)

    def process(self, x: np.ndarray) -> np.ndarray:
        dt = len(x) / self.sample_rate
        peak = float(np.max(np.abs(x))) if len(x) else 0.0
        level = 20 * math.log10(peak + 1e-9)
        # Ataque de 5 ms, soltura de 200 ms.
        tau = 0.005 if level > self.env_db else 0.2
        self.env_db += (level - self.env_db) * (1 - math.exp(-dt / tau))
        target = db_to_gain(-self._reduction(self.env_db))
        ramp = np.linspace(self.gain, target, len(x), endpoint=False, dtype=np.float32)
        self.gain = target
        return x * ramp


LEVEL_GATE_DB = -45.0
AUTO_MIN_DB = -12.0
AUTO_MAX_DB = 18.0


class AutoLevel:
    """Nível automático: mede a voz só quando há canto e leva ao alvo (média de ~3 s)."""

    def __init__(self, sample_rate: int) -> None:
        self.sample_rate = sample_rate
        self.level: float | None = None
        self.gain = 1.0

    def process(self, x: np.ndarray, target_db: float | None) -> np.ndarray:
        if target_db is None:
            goal = 1.0
        else:
            db = 10 * math.log10(float(np.mean(x * x)) + 1e-12)
            if db >= LEVEL_GATE_DB:
                k = 1 - math.exp(-(len(x) / self.sample_rate) / 2.5)
                self.level = db if self.level is None else self.level + (db - self.level) * k
            if self.level is None:
                goal = 1.0
            else:
                goal = db_to_gain(min(AUTO_MAX_DB, max(AUTO_MIN_DB, target_db - self.level)))
        k = 1 - math.exp(-(len(x) / self.sample_rate) / 0.3)
        new = self.gain + (goal - self.gain) * k
        ramp = np.linspace(self.gain, new, len(x), endpoint=False, dtype=np.float32)
        self.gain = new
        return x * ramp


# ---------------------------------------------------------------- afinação suave

MIN_HZ = 75.0
MAX_HZ = 1000.0
YIN_THRESHOLD = 0.15
SILENCE_RMS = 0.003
MAX_REFERENCE_PULL = 2.0
PITCH_SMOOTH_MS = 60.0
WINDOW_S = 0.0213
MIN_WET_SHIFT = 0.03
TUNE_LATENCY_S = WINDOW_S / 2


def target_note(sung: float, reference: float | None) -> float:
    """Nota da referência na oitava de quem canta; longe dela (ou sem), o semitom mais próximo."""
    if reference is not None:
        ref = round(reference)
        octave = ref + 12 * round((sung - ref) / 12)
        if abs(octave - sung) <= MAX_REFERENCE_PULL:
            return float(octave)
    return float(round(sung))


def yin(frame: np.ndarray, rate: float) -> float | None:
    """Altura em Hz pelo YIN (diferença calculada por FFT), ou None sem altura definida."""
    n = len(frame)
    max_lag = min(int(math.ceil(rate / MIN_HZ)), n // 2)
    min_lag = int(rate / MAX_HZ)
    w = n - max_lag
    if w <= 0:
        return None
    x = frame.astype(np.float64)
    size = 1 << int(math.ceil(math.log2(n + w)))
    fx = np.fft.rfft(x, size)
    fw = np.fft.rfft(x[:w], size)
    acf = np.fft.irfft(fx * np.conj(fw), size)[: max_lag + 1]
    sq = np.concatenate(([0.0], np.cumsum(x * x)))
    e0 = sq[w]
    etau = sq[np.arange(max_lag + 1) + w] - sq[np.arange(max_lag + 1)]
    d = np.maximum(e0 + etau - 2 * acf, 0.0)
    d[0] = 0
    cum = np.cumsum(d[1:])
    cmnd = np.ones(max_lag + 1)
    taus = np.arange(1, max_lag + 1)
    with np.errstate(divide="ignore", invalid="ignore"):
        cmnd[1:] = np.where(cum > 0, d[1:] * taus / cum, 1.0)
    below = np.nonzero(cmnd[min_lag + 1 : max_lag] < YIN_THRESHOLD)[0]
    if len(below) == 0:
        return None
    tau = int(below[0]) + min_lag + 1
    while tau + 1 < max_lag and cmnd[tau + 1] < cmnd[tau]:
        tau += 1
    a, b, c = cmnd[tau - 1], cmnd[tau], cmnd[tau + 1]
    denom = a - 2 * b + c
    shift = 0.5 * (a - c) / denom if abs(denom) > 1e-9 else 0.0
    return rate / (tau + shift)


class SoftTune:
    """Mesma afinação do AudioWorklet, vetorizada por bloco."""

    def __init__(self, sample_rate: int) -> None:
        self.sample_rate = sample_rate
        self.step = 2 if sample_rate > 32000 else 1
        rate = sample_rate / self.step
        max_lag = int(math.ceil(rate / MIN_HZ))
        self.frame_len = 1 << int(math.ceil(math.log2(max_lag * 2.5)))  # em amostras reduzidas
        self.hop = round(sample_rate * 0.01)
        self.window = round(sample_rate * WINDOW_S)
        size = 1 << int(
            math.ceil(math.log2(max(self.window * 2 + 8, self.frame_len * 2 * self.step)))
        )
        self.size = size
        self.buffer = np.zeros(size, dtype=np.float32)
        self.write = 0  # total de amostras escritas
        self.since_detect = 0
        self.smooth: float | None = None
        self.shift = 0.0
        self.wet = 0.0
        self.phase = 0.5
        self.strength = 0.4
        self.retune_ms = 120.0
        self.reference: float | None = None
        self.detected: float | None = None

    def _history(self, length: int) -> np.ndarray:
        idx = (self.write - length + np.arange(length)) % self.size
        return self.buffer[idx]

    def _detect(self) -> float | None:
        raw = self._history(self.frame_len * self.step)
        if self.step == 2:
            raw = 0.5 * (raw[0::2] + raw[1::2])
        if math.sqrt(float(np.mean(raw * raw))) < SILENCE_RMS:
            return None
        hz = yin(raw, self.sample_rate / self.step)
        return None if hz is None else hz_to_midi(hz)

    def _update(self) -> None:
        hop_ms = self.hop / self.sample_rate * 1000
        note = self._detect()
        self.detected = note
        goal = 0.0
        if note is None:
            self.smooth = None
        else:
            k = 1 - math.exp(-hop_ms / PITCH_SMOOTH_MS)
            if self.smooth is None or abs(note - self.smooth) > 1.5:
                self.smooth = note
            else:
                self.smooth += (note - self.smooth) * k
            goal = (target_note(self.smooth, self.reference) - self.smooth) * self.strength
        r = 1 - math.exp(-hop_ms / max(1.0, self.retune_ms))
        self.shift += (goal - self.shift) * r
        want = 1.0 if abs(self.shift) > MIN_WET_SHIFT else 0.0
        self.wet += (want - self.wet) * min(1.0, r * 2)

    def _read(self, positions: np.ndarray) -> np.ndarray:
        i = np.floor(positions).astype(np.int64)
        frac = (positions - i).astype(np.float32)
        a = self.buffer[i % self.size]
        b = self.buffer[(i + 1) % self.size]
        return a + (b - a) * frac

    def process(self, x: np.ndarray, enabled: bool) -> np.ndarray:
        n = len(x)
        idx = (self.write + np.arange(n)) % self.size
        self.buffer[idx] = x
        start = self.write
        self.write += n
        # Detecção a cada ~10 ms (no máximo uma por bloco curto; blocos longos, várias).
        self.since_detect += n
        while self.since_detect >= self.hop:
            self.since_detect -= self.hop
            self._update()
        if not enabled:
            self.wet = 0.0
            self.shift = 0.0
            return x
        w = self.window
        t = start + np.arange(n, dtype=np.float64)
        dry = self._read(t - (w / 2 + 1))
        if self.wet <= 0.001:
            self.phase = 0.5
            return dry
        ratio = 2 ** (self.shift / 12)
        phases = (self.phase + (1 - ratio) / w * np.arange(1, n + 1)) % 1.0
        self.phase = float(phases[-1])
        p2 = (phases + 0.5) % 1.0
        g1 = (np.sin(np.pi * phases) ** 2).astype(np.float32)
        shifted = g1 * self._read(t - (phases * w + 1)) + (1 - g1) * self._read(t - (p2 * w + 1))
        return dry + (shifted - dry) * np.float32(self.wet)


# ---------------------------------------------------------------- reverb e eco


def impulse(sample_rate: int, seconds: float, seed: int = 7) -> np.ndarray:
    """Ruído com decaimento cúbico, igual ao reverb do navegador."""
    length = max(1, int(sample_rate * seconds))
    rng = np.random.default_rng(seed)
    t = np.arange(length) / length
    return ((rng.random(length) * 2 - 1) * (1 - t) ** 3).astype(np.float32)


class Reverb:
    """Convolução particionada uniforme (overlap-save), partições do tamanho do bloco."""

    def __init__(self, sample_rate: int, block: int) -> None:
        self.sample_rate = sample_rate
        self.block = block
        self.decay = 0.0
        self.parts: np.ndarray | None = None  # (P, B+1) espectros da resposta
        self.fdl: np.ndarray | None = None  # linha de atraso no domínio da frequência
        self.pos = 0
        self.prev = np.zeros(block, dtype=np.float32)

    def set_decay(self, seconds: float) -> None:
        if seconds == self.decay:
            return
        self.decay = seconds
        ir = impulse(self.sample_rate, seconds)
        # Normaliza a energia para o volume do reverb não depender da duração.
        ir = ir / math.sqrt(float(np.sum(ir * ir)) + 1e-12) * 0.5
        b = self.block
        count = int(math.ceil(len(ir) / b))
        padded = np.zeros(count * b, dtype=np.float32)
        padded[: len(ir)] = ir
        segs = padded.reshape(count, b)
        self.parts = np.fft.rfft(np.concatenate([segs, np.zeros_like(segs)], axis=1), axis=1)
        self.fdl = np.zeros_like(self.parts)
        self.pos = 0

    def process(self, x: np.ndarray) -> np.ndarray:
        if self.parts is None or self.fdl is None:
            return np.zeros_like(x)
        b = self.block
        spec = np.fft.rfft(np.concatenate([self.prev, x]))
        self.prev = x.copy()
        self.pos = (self.pos - 1) % len(self.fdl)
        self.fdl[self.pos] = spec
        order = (self.pos + np.arange(len(self.fdl))) % len(self.fdl)
        acc = np.einsum("pk,pk->k", self.fdl[order], self.parts)
        return np.fft.irfft(acc)[b:].astype(np.float32)


class Echo:
    def __init__(self, sample_rate: int, max_s: float = 1.0) -> None:
        self.sample_rate = sample_rate
        self.size = 1 << int(math.ceil(math.log2(sample_rate * max_s + 4096)))
        self.buffer = np.zeros(self.size, dtype=np.float32)
        self.write = 0

    def process(self, x: np.ndarray, delay_s: float, feedback: float) -> np.ndarray:
        """Saída do eco (só as repetições). O atraso precisa ser maior que o bloco."""
        n = len(x)
        d = max(n, int(delay_s * self.sample_rate))
        idx = (self.write + np.arange(n)) % self.size
        delayed = self.buffer[(idx - d) % self.size]
        self.buffer[idx] = x + delayed * feedback
        self.write += n
        return delayed


# ---------------------------------------------------------------- cadeia completa


@dataclass
class VoiceChain:
    sample_rate: int
    block: int
    params: VoiceParams = field(default_factory=VoiceParams)

    def __post_init__(self) -> None:
        sr = self.sample_rate
        self.highpass = Highpass(sr)
        self.compressor = Compressor(sr)
        self.tune = SoftTune(sr)
        self.auto = AutoLevel(sr)
        self.reverb = Reverb(sr, self.block)
        self.echo = Echo(sr)
        self.trim = db_to_gain(self.params.trim_db)
        self.level_db = -100.0
        self.apply(self.params)

    def apply(self, params: VoiceParams) -> None:
        self.params = params
        self.tune.strength = params.tune_strength
        self.tune.retune_ms = params.tune_retune_ms
        if params.reverb > 0:
            self.reverb.set_decay(params.reverb_decay)

    def set_reference(self, midi: float | None) -> None:
        self.tune.reference = midi

    @property
    def note(self) -> float | None:
        """Nota cantada agora (voz original, antes da afinação), para a pontuação."""
        return self.tune.detected

    @property
    def latency_s(self) -> float:
        """Atraso que a própria cadeia acrescenta (só a afinação atrasa a voz)."""
        return TUNE_LATENCY_S if self.params.tune else 0.0

    def process(self, x: np.ndarray) -> np.ndarray:
        """Um bloco mono float32 (len == block) → um bloco mono float32."""
        p = self.params
        x = x.astype(np.float32, copy=False)
        self.level_db = 10 * math.log10(float(np.mean(x * x)) + 1e-12)
        y = self.highpass.process(x)
        if p.compressor:
            y = self.compressor.process(y)
        y = self.tune.process(y, p.tune)
        y = self.auto.process(y, p.auto_target_db)
        target_trim = db_to_gain(p.trim_db)
        y = y * np.linspace(self.trim, target_trim, len(y), endpoint=False, dtype=np.float32)
        self.trim = target_trim
        out = y.copy()
        if p.reverb > 0:
            out += self.reverb.process(y) * np.float32(p.reverb)
        echo = self.echo.process(y, p.echo_delay, p.echo_feedback if p.echo > 0 else 0.0)
        if p.echo > 0:
            out += echo * np.float32(p.echo)
        return np.clip(out, -1.0, 1.0)
