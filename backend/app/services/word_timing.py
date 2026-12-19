"""Tempo de cada palavra dentro das linhas do LRC (estimativa leve).

Distribui as palavras de cada linha pelos trechos com voz que caem entre o
início da linha e o da próxima, proporcional ao número de sílabas. Sem dados
de voz, usa uma duração típica de canto a partir do início da linha.

Todos os tempos devolvidos estão na escala do LRC (a mesma de `time_ms`).
"""

from __future__ import annotations

import re
from dataclasses import dataclass

Segment = tuple[int, int]

_VOWELS = re.compile(r"[aeiouyáéíóúâêôãõàüï]+", re.IGNORECASE)
# Tempo médio por sílaba cantada, usado sem dados de voz ou como teto da linha.
MS_PER_SYLLABLE = 280
MIN_LINE_MS = 600
DEFAULT_LAST_LINE_MS = 4000


@dataclass
class TimedWord:
    text: str
    start_ms: int
    end_ms: int


def syllables(word: str) -> int:
    return max(1, len(_VOWELS.findall(word)))


def _intersect(segments: list[Segment], start: int, end: int) -> list[Segment]:
    out = []
    for a, b in segments:
        if b <= start:
            continue
        if a >= end:
            break
        out.append((max(a, start), min(b, end)))
    return out


def _spread(words: list[str], intervals: list[Segment]) -> list[TimedWord]:
    """Reparte as palavras pelo tempo total dos intervalos, por sílabas."""
    weights = [syllables(w) for w in words]
    total_w = sum(weights)
    total_t = sum(b - a for a, b in intervals)

    def at(position: float) -> int:
        """Converte posição (0..total_t) no tempo real, pulando os silêncios."""
        for a, b in intervals:
            if position <= b - a:
                return round(a + position)
            position -= b - a
        return intervals[-1][1]

    result = []
    acc = 0
    for word, weight in zip(words, weights, strict=True):
        start = at(total_t * acc / total_w)
        acc += weight
        end = at(total_t * acc / total_w)
        result.append(TimedWord(word, start, max(end, start + 1)))
    return result


def line_words(
    text: str,
    start_ms: int,
    next_start_ms: int | None,
    segments: list[Segment] | None,
    offset_ms: int = 0,
) -> list[TimedWord]:
    """Palavras de uma linha com tempos. `offset_ms` converte LRC -> áudio
    (áudio = LRC − offset), na mesma convenção do player."""
    words = text.split()
    if not words:
        return []
    sung_ms = sum(syllables(w) for w in words) * MS_PER_SYLLABLE
    end_ms = next_start_ms if next_start_ms is not None else start_ms + DEFAULT_LAST_LINE_MS
    end_ms = max(end_ms, start_ms + MIN_LINE_MS)

    intervals: list[Segment] = []
    if segments:
        # Voz pode começar um pouco antes do tempo do LRC: tolera 150 ms.
        audio_start = start_ms - offset_ms - 150
        # ...e a próxima linha pode começar um pouco antes do LRC: corta 150 ms do fim.
        audio_end = end_ms - offset_ms - 150
        voiced = _intersect(segments, audio_start, audio_end)
        voiced_ms = sum(b - a for a, b in voiced)
        # Exige voz suficiente para não esticar uma palavra por uma pausa longa.
        if voiced_ms >= min(sung_ms, audio_end - audio_start) * 0.4:
            intervals = [(a + offset_ms, b + offset_ms) for a, b in voiced]

    if not intervals:
        intervals = [(start_ms, min(end_ms, start_ms + max(sung_ms, MIN_LINE_MS)))]
    return _spread(words, intervals)


# Silêncio na voz, dentro da palavra, a partir do qual o fim dela é cortado. Notas longas
# sustentadas continuam com voz e não são afetadas; só o trecho mudo depois da voz sai.
TRAIL_SILENCE_MS = 400
# Folga depois do ponto em que a voz caiu (a energia some um pouco antes do fim do som).
TRAIL_TAIL_MS = 80
MIN_WORD_MS = 120


def trim_trailing_silence(
    words: list[TimedWord], segments: list[Segment] | None, offset_ms: int = 0
) -> list[TimedWord]:
    """Corta o fim de palavras que avançam sobre silêncio da faixa de voz.

    Acontece sobretudo na última palavra da linha: o alinhamento (ou a estimativa) estende a
    palavra até o instrumental, e o destaque ficava se arrastando nela. Não há teto fixo de
    duração: uma palavra arrastada de propósito tem voz o tempo todo e fica intacta.
    `offset_ms` converte LRC -> áudio (áudio = LRC − offset), como no resto do player.
    """
    if not segments or not words:
        return words
    result = []
    for w in words:
        start = w.start_ms - offset_ms
        end = w.end_ms - offset_ms
        voiced_end = _first_silence(segments, start, end)
        if voiced_end is not None:
            new_end = max(voiced_end + TRAIL_TAIL_MS, start + MIN_WORD_MS)
            if new_end < end:
                w = TimedWord(w.text, w.start_ms, new_end + offset_ms)
        result.append(w)
    return result


def _first_silence(segments: list[Segment], start: int, end: int) -> int | None:
    """Onde a voz para dentro da palavra [start, end] (áudio), se depois dela vier um silêncio
    de pelo menos TRAIL_SILENCE_MS antes do fim da palavra; senão None.

    Olha o primeiro silêncio depois que a voz começa, e não só o último trecho com voz: a
    palavra esticada pode ir até a voz da frase seguinte, e essa voz não pode "salvar" o
    instrumental do meio.
    """
    inside = sorted((max(a, start), min(b, end)) for a, b in segments if a < end and b > start)
    if not inside:
        return None
    voiced_until = inside[0][1]
    for a, b in inside[1:]:
        if a - voiced_until >= TRAIL_SILENCE_MS:
            return voiced_until
        voiced_until = max(voiced_until, b)
    return voiced_until if end - voiced_until >= TRAIL_SILENCE_MS else None
