"""Alinhamento forçado palavra por palavra (CTC) da letra sobre a faixa de voz.

Usa o modelo multilíngue MMS de alinhamento (wav2vec2, 1130 línguas) via
`transformers`, rodando na CPU ou GPU. Cada linha do LRC é alinhada numa janela
de áudio em torno do tempo esperado, então diferenças de estrutura entre a
letra e a gravação (estúdio x ao vivo) não contaminam a música inteira.

O alinhamento é pesado (~1–2 min por música na CPU), por isso roda em segundo
plano e o resultado fica em `word_alignment.json` no cache da faixa.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import logging
import threading
import unicodedata
from dataclasses import dataclass
from typing import Protocol

import numpy as np

from app.services.cache import TrackCache
from app.services.vocal_activity import SAMPLE_RATE
from app.services.word_timing import TimedWord

log = logging.getLogger(__name__)

MODEL_ID = "MahmoudAshraf/mms-300m-1130-forced-aligner"
ALIGNMENT_FILE = "word_alignment.json"
# 2: limite de deslocamento por linha e piso que não passa do início da próxima linha.
ALIGNMENT_VERSION = 2
# Janela em volta do tempo esperado de cada linha (escala do áudio).
WINDOW_BEFORE_MS = 2500
WINDOW_AFTER_MS = 2000
# Média do log-prob por caractere abaixo disso = alinhamento não confiável.
MIN_MEAN_LOGPROB = -6.0
# A linha alinhada não pode começar mais longe que isso do tempo do LRC (já com o offset):
# mais longe é o alinhador agarrando palavras da linha vizinha.
MAX_LINE_SHIFT_MS = 1500
# Quanto antes do tempo do LRC a próxima linha pode começar, mesmo se a anterior "passou".
FLOOR_SLACK_MS = 500


class Aligner(Protocol):
    vocab: dict[str, int]
    blank: int
    frame_ms: float

    def log_probs(self, samples: np.ndarray) -> np.ndarray:
        """Emissões CTC (T, C) em log-probabilidade para áudio mono 16 kHz."""
        ...


def alignment_available() -> bool:
    return (
        importlib.util.find_spec("transformers") is not None
        and importlib.util.find_spec("torch") is not None
    )


class MmsAligner:
    """Carrega o modelo uma vez (download de ~1,2 GB na primeira vez)."""

    frame_ms = 20.0

    def __init__(self, model_id: str = MODEL_ID) -> None:
        import torch
        from transformers import AutoModelForCTC, AutoTokenizer

        log.info("carregando modelo de alinhamento %s (baixa ~1,2 GB na primeira vez)", model_id)
        self._torch = torch
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        self.model = AutoModelForCTC.from_pretrained(model_id).to(self.device).eval()
        tokenizer = AutoTokenizer.from_pretrained(model_id, word_delimiter_token=None)
        self.vocab = {k.lower(): v for k, v in tokenizer.get_vocab().items()}
        self.blank = self.vocab.get("<blank>", tokenizer.pad_token_id or 0)
        ratio = getattr(self.model.config, "inputs_to_logits_ratio", 320)
        self.frame_ms = ratio * 1000 / SAMPLE_RATE
        log.info("modelo de alinhamento pronto em %s", self.device)

    def _emit(self, x) -> np.ndarray:
        torch = self._torch
        with torch.inference_mode():
            logits = self.model(x.unsqueeze(0).to(self.device)).logits[0]
            return torch.log_softmax(logits.float(), dim=-1).cpu().numpy()

    def log_probs(self, samples: np.ndarray) -> np.ndarray:
        """Áudio longo vai em janelas de 30 s com 2 s de contexto de cada lado."""
        torch = self._torch
        x = torch.from_numpy(np.ascontiguousarray(samples, dtype=np.float32))
        x = (x - x.mean()) / torch.sqrt(x.var() + 1e-7)
        ratio = round(self.frame_ms * SAMPLE_RATE / 1000)
        window, context = 30 * SAMPLE_RATE, 2 * SAMPLE_RATE
        if len(x) <= window + 2 * context:
            return self._emit(x)
        parts = []
        for start in range(0, len(x), window):
            a = max(0, start - context)
            b = min(len(x), start + window + context)
            emission = self._emit(x[a:b])
            skip = (start - a) // ratio
            keep = (min(start + window, len(x)) - start) // ratio
            parts.append(emission[skip : skip + keep])
        return np.concatenate(parts)


def tokenize_word(word: str, vocab: dict[str, int]) -> list[int]:
    """Minúsculas, sem acentos, só caracteres que o modelo conhece."""
    plain = unicodedata.normalize("NFKD", word.lower())
    return [vocab[c] for c in plain if c in vocab and not unicodedata.combining(c)]


def ctc_viterbi(log_probs: np.ndarray, targets: list[int], blank: int) -> np.ndarray | None:
    """Caminho CTC mais provável forçado aos `targets`.

    Devolve, para cada frame, o índice do token alvo emitido (ou −1 para blank),
    ou None se o áudio for curto demais para a sequência.
    """
    frames = log_probs.shape[0]
    n = len(targets)
    if n == 0:
        return None
    states = 2 * n + 1
    ext = np.full(states, blank, dtype=np.int64)
    ext[1::2] = targets
    # Pode pular o blank entre dois tokens diferentes.
    skip = np.zeros(states, dtype=bool)
    skip[3::2] = ext[3::2] != ext[1:-2:2]
    repeats = int(np.sum(ext[3::2] == ext[1:-2:2]))
    if frames < n + repeats:
        return None

    neg = -np.inf
    alpha = np.full(states, neg)
    alpha[0] = log_probs[0, blank]
    alpha[1] = log_probs[0, ext[1]]
    back = np.zeros((frames, states), dtype=np.int8)  # 0: fica, 1: veio de s−1, 2: de s−2
    for t in range(1, frames):
        stay = alpha
        prev1 = np.concatenate(([neg], alpha[:-1]))
        prev2 = np.concatenate(([neg, neg], alpha[:-2]))
        prev2 = np.where(skip, prev2, neg)
        stacked = np.stack([stay, prev1, prev2])
        choice = np.argmax(stacked, axis=0)
        alpha = stacked[choice, np.arange(states)] + log_probs[t, ext]
        back[t] = choice

    last = states - 1 if alpha[-1] >= alpha[-2] else states - 2
    if not np.isfinite(alpha[last]):
        return None
    path = np.empty(frames, dtype=np.int64)
    s = last
    for t in range(frames - 1, -1, -1):
        path[t] = s
        # int(): com NumPy 2, int − int8 vira int8 e estoura em letras com mais de 127 estados.
        s -= int(back[t, s])
    return np.where(path % 2 == 1, (path - 1) // 2, -1)


@dataclass
class LineSpec:
    text: str
    start_ms: int  # escala do LRC
    next_start_ms: int | None


@dataclass
class _Window:
    words: list[str]
    tokens: list[list[int]]
    win_start: int  # escala do áudio
    path: np.ndarray
    score: float  # média do log-prob por frame de caractere (0 = perfeito)


def _align_window(
    samples: np.ndarray, line: LineSpec, offset_ms: int, aligner: Aligner, floor_ms: int = 0
) -> _Window | None:
    words = line.text.split()
    tokens = [tokenize_word(w, aligner.vocab) for w in words]
    targets = [tok for word in tokens for tok in word]
    if not targets:
        return None

    end_lrc = line.next_start_ms if line.next_start_ms is not None else line.start_ms + 6000
    win_start = max(floor_ms, line.start_ms - offset_ms - WINDOW_BEFORE_MS, 0)
    win_end = min(end_lrc - offset_ms + WINDOW_AFTER_MS, len(samples) * 1000 // SAMPLE_RATE)
    if win_end - win_start < 300:
        return None
    chunk = samples[win_start * SAMPLE_RATE // 1000 : win_end * SAMPLE_RATE // 1000]
    lp = aligner.log_probs(chunk)
    path = ctc_viterbi(lp, targets, aligner.blank)
    if path is None:
        return None
    frame_tokens = np.nonzero(path >= 0)[0]
    score = float(np.mean(lp[frame_tokens, np.array(targets)[path[frame_tokens]]]))
    return _Window(words, tokens, win_start, path, score)


def line_score(
    samples: np.ndarray, line: LineSpec, offset_ms: int, aligner: Aligner
) -> float | None:
    """Quanto o texto da linha bate com a voz na janela esperada (log-prob médio, 0 é o máximo)."""
    window = _align_window(samples, line, offset_ms, aligner)
    return window.score if window else None


def align_line(
    samples: np.ndarray, line: LineSpec, offset_ms: int, aligner: Aligner, floor_ms: int = 0
) -> list[TimedWord] | None:
    """Alinha uma linha numa janela do áudio. Tempos devolvidos na escala do LRC."""
    window = _align_window(samples, line, offset_ms, aligner, floor_ms)
    if window is None:
        return None
    words, tokens, win_start, path, score = (
        window.words,
        window.tokens,
        window.win_start,
        window.path,
        window.score,
    )
    if score < MIN_MEAN_LOGPROB:
        log.info("linha %r: alinhamento fraco (%.2f), usando estimativa", line.text, score)
        return None

    result: list[TimedWord] = []
    cursor = 0
    for word, word_tokens in zip(words, tokens, strict=True):
        if not word_tokens:
            # Palavra só com símbolos: cola na anterior.
            at = result[-1].end_ms if result else win_start + offset_ms
            result.append(TimedWord(word, at, at))
            continue
        indices = range(cursor, cursor + len(word_tokens))
        cursor += len(word_tokens)
        frames = np.nonzero(np.isin(path, list(indices)))[0]
        start = win_start + frames[0] * aligner.frame_ms
        end = win_start + (frames[-1] + 1) * aligner.frame_ms
        result.append(TimedWord(word, round(start + offset_ms), round(end + offset_ms)))
    return result


def align_full(
    samples: np.ndarray, texts: list[str], aligner: Aligner
) -> list[list[TimedWord] | None]:
    """Letra sem tempos: alinha o texto inteiro sobre a faixa de voz inteira.
    Tempos na escala do áudio."""
    lines_words = [text.split() for text in texts]
    tokens = [[tokenize_word(w, aligner.vocab) for w in words] for words in lines_words]
    targets = [tok for line in tokens for word in line for tok in word]
    if not targets:
        return [None] * len(texts)
    lp = aligner.log_probs(samples)
    path = ctc_viterbi(lp, targets, aligner.blank)
    if path is None:
        raise RuntimeError("áudio curto demais para a letra")
    target_ids = np.array(targets)

    # Primeiro e último frame de cada token alvo.
    first = np.full(len(targets), -1)
    last = np.full(len(targets), -1)
    frames = np.nonzero(path >= 0)[0]
    for f in frames:
        k = path[f]
        if first[k] < 0:
            first[k] = f
        last[k] = f

    result: list[list[TimedWord] | None] = []
    cursor = 0
    for words, word_tokens in zip(lines_words, tokens, strict=True):
        count = sum(len(t) for t in word_tokens)
        if count == 0:
            result.append(None)
            continue
        line_frames = [
            f for k in range(cursor, cursor + count) for f in range(first[k], last[k] + 1)
        ]
        score = float(np.mean(lp[line_frames, target_ids[path[line_frames]]]))
        timed: list[TimedWord] = []
        k = cursor
        for word, wt in zip(words, word_tokens, strict=True):
            if not wt:
                at = timed[-1].end_ms if timed else round(first[k] * aligner.frame_ms)
                timed.append(TimedWord(word, at, at))
                continue
            start = round(first[k] * aligner.frame_ms)
            end = round((last[k + len(wt) - 1] + 1) * aligner.frame_ms)
            timed.append(TimedWord(word, start, end))
            k += len(wt)
        cursor += count
        result.append(timed if score >= MIN_MEAN_LOGPROB else None)
    return result


# Quantos trechos de cada letra candidata são alinhados para dar a nota.
MATCH_SAMPLES = 8
# Nota de um trecho que nem alinhou (texto sem nada a ver com a janela).
MATCH_FAIL_SCORE = -20.0


def match_score(
    samples: np.ndarray,
    lines: list[LineSpec],
    offset_ms: int,
    aligner: Aligner,
    count: int = MATCH_SAMPLES,
) -> float:
    """Mediana das notas de `count` linhas espalhadas pela letra (0 é o máximo).

    Letra certa e no tempo certo dá perto de 0 (tipicamente -1 a -3); outra versão, outra
    música ou outro tempo dá bem menos, porque o texto não aparece na janela esperada."""
    usable = [ln for ln in lines if any(c.isalpha() for c in ln.text)]
    if not usable:
        return MATCH_FAIL_SCORE
    if len(usable) > count:
        step = (len(usable) - 1) / (count - 1)
        usable = [usable[round(i * step)] for i in range(count)]
    scores = [line_score(samples, ln, offset_ms, aligner) for ln in usable]
    values = [MATCH_FAIL_SCORE if s is None else max(s, MATCH_FAIL_SCORE) for s in scores]
    return round(float(np.median(values)), 3)


def lyrics_key(lines: list[LineSpec], offset_ms: int) -> str:
    raw = json.dumps([[ln.text, ln.start_ms] for ln in lines] + [offset_ms])
    return hashlib.sha1(raw.encode()).hexdigest()[:16]


class WordAlignmentService:
    """Roda o alinhamento em segundo plano (uma música por vez) e guarda no cache."""

    def __init__(self, cache: TrackCache, vocals_loader, aligner_factory=MmsAligner) -> None:
        self.cache = cache
        self.vocals_loader = vocals_loader
        self.aligner_factory = aligner_factory
        self._aligner: Aligner | None = None
        self._lock = threading.Lock()
        self._running: set[str] = set()
        self._failed: dict[str, str] = {}
        # A fila e a tela da letra chamam start() ao mesmo tempo: um job por letra.
        self._jobs = threading.Lock()
        self.enabled = alignment_available()

    def cached(self, video_id: str, key: str) -> list[list[TimedWord] | None] | None:
        data = self.cache.read_json(video_id, ALIGNMENT_FILE)
        if not isinstance(data, dict) or data.get("version") != ALIGNMENT_VERSION:
            return None
        if data.get("key") != key:
            return None
        return [
            [TimedWord(w["text"], w["start_ms"], w["end_ms"]) for w in line] if line else None
            for line in data["lines"]
        ]

    def status(self, video_id: str, key: str) -> str | None:
        """'aligned', 'aligning', 'failed' ou None (indisponível)."""
        if self.cached(video_id, key) is not None:
            return "aligned"
        if f"{video_id}:{key}" in self._running:
            return "aligning"
        if f"{video_id}:{key}" in self._failed:
            return "failed"
        return None

    def start(
        self, video_id: str, lines: list[LineSpec], offset_ms: int, full: bool = False
    ) -> str | None:
        if not self.enabled:
            return None
        key = lyrics_key(lines, offset_ms)
        job = f"{video_id}:{key}"
        with self._jobs:
            current = self.status(video_id, key)
            if current is not None:
                return current
            self._running.add(job)
        thread = threading.Thread(
            target=self._run, args=(video_id, key, lines, offset_ms, full), daemon=True
        )
        thread.start()
        return "aligning"

    def _run(
        self, video_id: str, key: str, lines: list[LineSpec], offset_ms: int, full: bool
    ) -> None:
        job = f"{video_id}:{key}"
        try:
            with self._lock:
                if self._aligner is None:
                    self._aligner = self.aligner_factory()
                samples = self.vocals_loader(video_id)
                if samples is None:
                    raise RuntimeError("faixa de voz indisponível")
                if full:
                    aligned = align_full(samples, [ln.text for ln in lines], self._aligner)
                else:
                    aligned = self.align(samples, lines, offset_ms, self._aligner)
            self.cache.write_json(
                video_id,
                ALIGNMENT_FILE,
                {
                    "version": ALIGNMENT_VERSION,
                    "key": key,
                    "lines": [[w.__dict__ for w in line] if line else None for line in aligned],
                },
            )
            ok = sum(1 for line in aligned if line)
            log.info("%s: %d/%d linhas alinhadas palavra por palavra", video_id, ok, len(lines))
        except Exception as exc:  # noqa: BLE001 - cai para a estimativa leve
            log.exception("%s: alinhamento falhou", video_id)
            self._failed[job] = str(exc)
        finally:
            self._running.discard(job)

    def score_candidates(
        self, video_id: str, candidates: dict[int, tuple[list[LineSpec], int]]
    ) -> dict[int, float]:
        """Nota de cada letra candidata ({id: (linhas, offset)}) contra a voz desta faixa.

        Alinha só alguns trechos espalhados de cada letra (rápido) e usa a mediana."""
        with self._lock:
            if self._aligner is None:
                self._aligner = self.aligner_factory()
            samples = self.vocals_loader(video_id)
            if samples is None:
                return {}
            return {
                cid: match_score(samples, lines, offset, self._aligner)
                for cid, (lines, offset) in candidates.items()
            }

    @staticmethod
    def align(
        samples: np.ndarray, lines: list[LineSpec], offset_ms: int, aligner: Aligner
    ) -> list[list[TimedWord] | None]:
        result: list[list[TimedWord] | None] = []
        floor = 0  # escala do áudio: a próxima linha não começa antes do fim da anterior
        for line in lines:
            # Se a linha anterior se esticou demais, o piso não pode empurrar esta para
            # depois do tempo dela: era isso que atrasava todas as linhas seguintes.
            expected = line.start_ms - offset_ms
            line_floor = min(floor, max(0, expected - FLOOR_SLACK_MS))
            words = align_line(samples, line, offset_ms, aligner, floor_ms=line_floor)
            if words and abs(words[0].start_ms - line.start_ms) > MAX_LINE_SHIFT_MS:
                log.info(
                    "linha %r: alinhada %d ms longe do LRC, usando estimativa",
                    line.text,
                    words[0].start_ms - line.start_ms,
                )
                words = None
            result.append(words)
            if words:
                floor = max(floor, words[-1].end_ms - offset_ms - 200)
        return result
