"""Parser/normalizador de letras em .lrc, com fallback para texto simples."""

from __future__ import annotations

import re
from dataclasses import dataclass, field

# [mm:ss], [mm:ss.x], [mm:ss.xx], [mm:ss.xxx] e a variante [mm:ss:xx].
_TIME_TAG = re.compile(r"\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]")
# Tags de metadados: [ar:Artista], [ti:Título], [offset:+250] ...
_META_TAG = re.compile(r"^\[([a-zA-Z#]+):(.*)\]\s*$")
# Tags de palavra do formato "enhanced LRC": <mm:ss.xx>
_WORD_TAG = re.compile(r"<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>")


@dataclass
class ParsedLine:
    time_ms: int | None
    text: str


@dataclass
class ParsedLyrics:
    synced: bool
    lines: list[ParsedLine]
    offset_ms: int = 0
    meta: dict[str, str] = field(default_factory=dict)


def _to_ms(minutes: str, seconds: str, fraction: str | None) -> int:
    ms = int(minutes) * 60_000 + int(seconds) * 1000
    if fraction:
        # "5" -> 500 ms, "05" -> 50 ms, "005" -> 5 ms
        ms += int(fraction.ljust(3, "0")[:3])
    return ms


def has_timestamps(content: str) -> bool:
    return any(_TIME_TAG.match(line.strip()) for line in content.splitlines())


def parse_plain(content: str) -> ParsedLyrics:
    lines = [line.strip() for line in content.replace("\r\n", "\n").split("\n")]
    # Remove linhas vazias nas pontas, mantém as do meio (separação de estrofes).
    while lines and not lines[0]:
        lines.pop(0)
    while lines and not lines[-1]:
        lines.pop()
    return ParsedLyrics(synced=False, lines=[ParsedLine(None, text) for text in lines])


def parse_lrc(content: str) -> ParsedLyrics:
    """Interpreta LRC. Sem nenhum timestamp válido, cai para texto simples.

    O offset da tag [offset:] é aplicado aos tempos (positivo = letra adiantada,
    conforme a convenção do formato) e também devolvido em `offset_ms`.
    """
    meta: dict[str, str] = {}
    timed: list[tuple[int, int, str]] = []  # (tempo, ordem, texto) para sort estável

    for raw_line in content.replace("\r\n", "\n").split("\n"):
        line = raw_line.strip()
        if not line:
            continue

        stamps: list[int] = []
        rest = line
        while True:
            match = _TIME_TAG.match(rest)
            if not match:
                break
            stamps.append(_to_ms(*match.groups()))
            rest = rest[match.end() :]

        if stamps:
            text = _WORD_TAG.sub("", rest).strip()
            text = re.sub(r"\s{2,}", " ", text)
            for stamp in stamps:
                timed.append((stamp, len(timed), text))
            continue

        meta_match = _META_TAG.match(line)
        if meta_match:
            meta[meta_match.group(1).lower()] = meta_match.group(2).strip()
        # Linhas sem timestamp num LRC são ignoradas.

    if not timed:
        return parse_plain(content)

    offset_ms = 0
    if "offset" in meta:
        try:
            offset_ms = int(meta["offset"])
        except ValueError:
            offset_ms = 0

    timed.sort(key=lambda item: (item[0], item[1]))
    lines = [ParsedLine(max(0, stamp - offset_ms), text) for stamp, _, text in timed]
    return ParsedLyrics(synced=True, lines=lines, offset_ms=offset_ms, meta=meta)


def parse_lyrics(content: str, fmt: str = "auto") -> ParsedLyrics:
    if fmt == "text":
        return parse_plain(content)
    if fmt == "lrc":
        return parse_lrc(content)
    return parse_lrc(content) if has_timestamps(content) else parse_plain(content)
