"""Letras: busca automática no LRCLIB e override manual, com cache em disco."""

from __future__ import annotations

import asyncio
import logging
import re
import time
from typing import Any

import httpx

from app.config import Settings
from app.lrc import ParsedLyrics, parse_lyrics
from app.models import (
    LyricLine,
    Lyrics,
    LyricsOption,
    LyricsOptions,
    LyricsSource,
    LyricsSourceInfo,
    LyricsStatus,
    LyricWord,
    TrackMetadata,
)
from app.services.cache import LYRICS_FILE, MANUAL_LYRICS_FILE, TrackCache
from app.services.vocal_activity import VocalActivityService, estimate_offset
from app.services.word_alignment import LineSpec, WordAlignmentService, lyrics_key
from app.services.word_timing import TimedWord, line_words, trim_trailing_silence

log = logging.getLogger(__name__)

# Sufixos comuns em títulos do YouTube que atrapalham a busca.
_NOISE = re.compile(
    r"[\(\[][^\)\]]*(official|oficial|video|vídeo|clipe|lyric|letra|audio|áudio|"
    r"hd|4k|remaster|live|ao vivo|visualizer|mv)[^\)\]]*[\)\]]",
    re.IGNORECASE,
)
_FEAT = re.compile(r"\s+(feat\.?|ft\.?|part\.?)\s+.*$", re.IGNORECASE)


def guess_artist_title(meta: TrackMetadata) -> tuple[str | None, str]:
    """Usa artist/track do yt-dlp quando existem; senão tenta 'Artista - Título'."""
    if meta.artist and meta.track:
        return meta.artist.split(",")[0].strip(), meta.track.strip()

    title = _NOISE.sub("", meta.title)
    title = re.sub(r"\s{2,}", " ", title).strip(" -|")
    for sep in (" - ", " – ", " — ", " | "):
        if sep in title:
            artist, song = title.split(sep, 1)
            return artist.strip(), _FEAT.sub("", song).strip()

    channel = meta.channel or meta.artist
    if channel:
        channel = re.sub(r"\s*(- Topic|VEVO|Official)$", "", channel, flags=re.IGNORECASE).strip()
    return channel, _FEAT.sub("", title).strip()


def to_lyrics(video_id: str, source: LyricsSource, parsed: ParsedLyrics, raw: str) -> Lyrics:
    return Lyrics(
        video_id=video_id,
        source=source,
        synced=parsed.synced,
        offset_ms=parsed.offset_ms,
        lines=[LyricLine(time_ms=line.time_ms, text=line.text) for line in parsed.lines],
        raw=raw,
    )


def empty_lyrics(video_id: str) -> Lyrics:
    return Lyrics(video_id=video_id, source=LyricsSource.none, synced=False, lines=[])


# Resultado da comparação das letras candidatas com a voz (escolha automática).
MATCH_FILE = "lyrics_match.json"
MATCH_VERSION = 1
# Quantas letras sincronizadas (as de duração mais próxima) entram na comparação.
MATCH_CANDIDATES = 3

# Com o LRCLIB fora, quanto esperar para a fila tentar buscar a letra de novo.
PREFETCH_RETRY_S = 60.0

# Até quantos segundos de diferença para o vídeo uma letra conta como "Melhor escolha".
BEST_DELTA_S = 5.0
# Quantas letras mostrar na escolha (as melhores; a que está em uso sempre aparece).
MAX_OPTIONS = 5


class LrclibClient:
    def __init__(self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None):
        self.settings = settings
        self.transport = transport

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            base_url=self.settings.lrclib_base_url,
            timeout=self.settings.lrclib_timeout_s,
            headers={"User-Agent": self.settings.http_user_agent},
            transport=self.transport,
        )

    async def get_exact(
        self, artist: str, title: str, duration_s: float | None
    ) -> dict[str, Any] | None:
        params: dict[str, Any] = {"artist_name": artist, "track_name": title}
        if duration_s:
            params["duration"] = round(duration_s)
        async with self._client() as client:
            resp = await client.get("/api/get", params=params)
        if resp.status_code == 404:
            return None
        resp.raise_for_status()
        return resp.json()

    async def get_by_id(self, lrclib_id: int) -> dict[str, Any] | None:
        async with self._client() as client:
            resp = await client.get(f"/api/get/{lrclib_id}")
        if resp.status_code == 404:
            return None
        resp.raise_for_status()
        return resp.json()

    async def search(self, artist: str | None, title: str) -> list[dict[str, Any]]:
        query = f"{artist} {title}" if artist else title
        async with self._client() as client:
            resp = await client.get("/api/search", params={"q": query})
        resp.raise_for_status()
        return [r for r in resp.json() if r.get("syncedLyrics") or r.get("plainLyrics")]

    @staticmethod
    def rank(results: list[dict[str, Any]], duration_s: float | None) -> list[dict[str, Any]]:
        """Melhores primeiro: sincronizada com duração batendo (±BEST_DELTA_S), depois
        as demais sincronizadas, depois só texto; dentro de cada grupo, a mais próxima."""

        def score(r: dict[str, Any]) -> tuple[int, float]:
            delta = abs((r.get("duration") or 0) - duration_s) if duration_s else 0.0
            if r.get("syncedLyrics"):
                return (0 if duration_s and delta <= BEST_DELTA_S else 1, delta)
            return (2, delta)

        return sorted(results, key=score)

    async def find(
        self, artist: str | None, title: str, duration_s: float | None
    ) -> dict[str, Any] | None:
        if artist:
            exact = await self.get_exact(artist, title, duration_s)
            if exact:
                return exact
        ranked = self.rank(await self.search(artist, title), duration_s)
        return ranked[0] if ranked else None


def preview(record: dict[str, Any]) -> str:
    raw = record.get("plainLyrics") or record.get("syncedLyrics") or ""
    lines = [ln for ln in raw.splitlines() if ln.strip()]
    lines = [ln.split("]", 1)[-1].strip() if ln.startswith("[") else ln for ln in lines]
    return " / ".join(lines[:3])


def source_info(record: dict[str, Any]) -> LyricsSourceInfo:
    return LyricsSourceInfo(
        lrclib_id=record.get("id"),
        track_name=record.get("trackName"),
        artist_name=record.get("artistName"),
        album_name=record.get("albumName"),
        duration_s=record.get("duration"),
        synced=bool(record.get("syncedLyrics")),
    )


def lyrics_from_record(video_id: str, record: dict[str, Any]) -> Lyrics:
    raw = record.get("syncedLyrics") or record.get("plainLyrics") or ""
    parsed = parse_lyrics(raw, "lrc" if record.get("syncedLyrics") else "text")
    lyrics = to_lyrics(video_id, LyricsSource.lrclib, parsed, raw)
    return lyrics.model_copy(update={"source_info": source_info(record)})


class LyricsService:
    def __init__(
        self,
        cache: TrackCache,
        client: LrclibClient,
        vocals: VocalActivityService | None = None,
        alignment: WordAlignmentService | None = None,
    ) -> None:
        self.cache = cache
        self.client = client
        self.vocals = vocals
        self.alignment = alignment
        # Busca da letra em segundo plano para a fila saber se a música tem letra.
        self._prefetching: set[str] = set()
        self._retry_at: dict[str, float] = {}
        self._tasks: set[asyncio.Task[None]] = set()

    def status(self, video_id: str, meta: TrackMetadata) -> LyricsStatus:
        """Se a faixa pronta tem letra. Sem letra em cache, dispara a busca (uma por vez, e
        de novo só depois de PREFETCH_RETRY_S se o LRCLIB estava fora) e responde "pending"."""
        if meta.kind == "video":
            return "not_needed"
        cached = self._load_cached(video_id)
        if cached is None:
            self._schedule_prefetch(video_id, meta)
            return "pending"
        if not any(line.text.strip() for line in cached.lines):
            return "missing"
        return self._timing_status(cached)

    def _timing_status(self, lyrics: Lyrics) -> LyricsStatus:
        """Letra sem tempos só fica pronta depois de alinhada à voz: dispara o alinhamento em
        segundo plano (uma vez por letra) e responde "aligning" até ele terminar. Sem o
        alinhador instalado, a letra sem tempos vale como está."""
        if lyrics.synced or self.alignment is None or not self.alignment.enabled:
            return "found"
        if self.vocals is None or not self.cache.is_ready(lyrics.video_id):
            return "found"
        specs = [LineSpec(line.text, -1, None) for line in lyrics.lines]
        state = self.alignment.start(lyrics.video_id, specs, 0, full=True)
        if state == "aligned":
            return "found"
        if state == "failed":
            return "align_failed"
        return "aligning"

    def _schedule_prefetch(self, video_id: str, meta: TrackMetadata) -> None:
        if video_id in self._prefetching or time.monotonic() < self._retry_at.get(video_id, 0):
            return
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:  # chamado fora do servidor: fica para a próxima consulta
            return
        self._prefetching.add(video_id)
        task = loop.create_task(self._prefetch(video_id, meta))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _prefetch(self, video_id: str, meta: TrackMetadata) -> None:
        try:
            await self._get(video_id, meta, refresh=False)
        except Exception:  # noqa: BLE001 - a fila segue tratando como "pending"
            log.exception("%s: busca da letra para a fila falhou", video_id)
        finally:
            self._prefetching.discard(video_id)
            self._retry_at[video_id] = time.monotonic() + PREFETCH_RETRY_S

    def _enrich(self, lyrics: Lyrics) -> Lyrics:
        """Acrescenta offset automático e tempos por palavra (não gravados no lyrics.json)."""
        if not lyrics.synced:
            return self._enrich_plain(lyrics)
        segments = None
        if self.vocals is not None and self.cache.is_ready(lyrics.video_id):
            segments = self.vocals.segments(lyrics.video_id)

        update: dict[str, object] = {}
        offset = 0
        if segments:
            times = [ln.time_ms for ln in lyrics.lines if ln.time_ms is not None and ln.text]
            estimate = estimate_offset(times, segments)
            if estimate is not None:
                log.info(
                    "%s: offset automático %+d ms (confiança %.2f)",
                    lyrics.video_id,
                    estimate.offset_ms,
                    estimate.confidence,
                )
                offset = estimate.offset_ms
                update["auto_offset_ms"] = estimate.offset_ms
                update["auto_offset_confidence"] = estimate.confidence

        timed = [(i, line) for i, line in enumerate(lyrics.lines) if line.time_ms is not None]
        specs = []
        for pos, (_, line) in enumerate(timed):
            following = timed[pos + 1][1].time_ms if pos + 1 < len(timed) else None
            specs.append(LineSpec(line.text, line.time_ms, following))  # type: ignore[arg-type]

        # Alinhamento preciso (se disponível e pronto); senão, estimativa leve.
        aligned: list[list[TimedWord] | None] | None = None
        word_timing = "voice" if segments else "estimate"
        if self.alignment is not None and self.alignment.enabled and segments:
            key = lyrics_key(specs, offset)
            aligned = self.alignment.cached(lyrics.video_id, key)
            if aligned is not None:
                word_timing = "aligned"
            elif self.alignment.start(lyrics.video_id, specs, offset) == "aligning":
                word_timing = "aligning"

        lines = list(lyrics.lines)
        previous_time = -1
        for pos, ((i, line), spec) in enumerate(zip(timed, specs, strict=True)):
            words = aligned[pos] if aligned and pos < len(aligned) else None
            time_ms = line.time_ms
            if words:
                # A linha acende um pouco antes da primeira palavra cantada.
                time_ms = max(words[0].start_ms - 300, previous_time + 1, 0)
            else:
                words = line_words(spec.text, spec.start_ms, spec.next_start_ms, segments, offset)
            # Fim da palavra que avança sobre o instrumental sai (o destaque não se arrasta).
            words = trim_trailing_silence(words, segments, offset)
            previous_time = time_ms or 0
            lines[i] = line.model_copy(
                update={
                    "time_ms": time_ms,
                    "words": [
                        LyricWord(text=w.text, start_ms=w.start_ms, end_ms=w.end_ms) for w in words
                    ],
                }
            )
        update["lines"] = lines
        update["word_timing"] = word_timing
        return lyrics.model_copy(update=update)

    def _enrich_plain(self, lyrics: Lyrics) -> Lyrics:
        """Letra sem tempos: com o alinhador, gera tempos de linha e palavra pela voz."""
        if (
            self.alignment is None
            or not self.alignment.enabled
            or not lyrics.lines
            or self.vocals is None
            or not self.cache.is_ready(lyrics.video_id)
        ):
            return lyrics
        specs = [LineSpec(line.text, -1, None) for line in lyrics.lines]
        key = lyrics_key(specs, 0)
        aligned = self.alignment.cached(lyrics.video_id, key)
        if aligned is None:
            status = self.alignment.start(lyrics.video_id, specs, 0, full=True)
            if status == "aligning":
                return lyrics.model_copy(update={"word_timing": "aligning"})
            return lyrics

        segments = self.vocals.segments(lyrics.video_id)
        lines = []
        previous = 0
        for i, line in enumerate(lyrics.lines):
            words = aligned[i] if i < len(aligned) else None
            if words:
                time_ms = max(words[0].start_ms - 300, previous)
                timed = words
            else:
                # Sem alinhamento (linha vazia ou fraca): fica no tempo da anterior.
                time_ms = previous
                following = next((w[0].start_ms for w in aligned[i + 1 :] if w), None)
                timed = line_words(line.text, time_ms, following, None)
            timed = trim_trailing_silence(timed, segments)
            previous = time_ms
            lines.append(
                line.model_copy(
                    update={
                        "time_ms": time_ms,
                        "words": [
                            LyricWord(text=w.text, start_ms=w.start_ms, end_ms=w.end_ms)
                            for w in timed
                        ],
                    }
                )
            )
        return lyrics.model_copy(update={"synced": True, "lines": lines, "word_timing": "aligned"})

    async def with_auto_offset(self, lyrics: Lyrics) -> Lyrics:
        return await asyncio.to_thread(self._enrich, lyrics)

    def _load_cached(self, video_id: str) -> Lyrics | None:
        data = self.cache.read_json(video_id, LYRICS_FILE)
        return Lyrics.model_validate(data) if data else None

    async def get(self, video_id: str, meta: TrackMetadata, refresh: bool = False) -> Lyrics:
        return await self.with_auto_offset(await self._get(video_id, meta, refresh))

    async def _get(self, video_id: str, meta: TrackMetadata, refresh: bool) -> Lyrics:
        cached = self._load_cached(video_id)
        if cached and cached.source == LyricsSource.manual:
            return cached  # override manual sempre vence
        if cached and not refresh:
            return cached

        artist, title = guess_artist_title(meta)
        log.info("LRCLIB: buscando artista=%r título=%r", artist, title)
        try:
            found = await self.client.find(artist, title, meta.duration_s)
        except httpx.HTTPError as exc:
            log.warning("LRCLIB indisponível: %s", exc)
            return cached or empty_lyrics(video_id)

        if not found:
            log.info("LRCLIB: sem letra para %s", video_id)
            lyrics = empty_lyrics(video_id)
        else:
            lyrics = lyrics_from_record(video_id, found)
        self.cache.write_json(video_id, LYRICS_FILE, lyrics.model_dump(mode="json"))
        return lyrics

    def _chosen_by_person(self, video_id: str) -> bool:
        cached = self._load_cached(video_id)
        if cached is None:
            return False
        if cached.source == LyricsSource.manual:
            return True
        return bool(cached.source_info and cached.source_info.chosen_by == "user")

    async def auto_choose(self, video_id: str, meta: TrackMetadata) -> None:
        """Logo depois da separação: compara com a voz (MMS) as letras sincronizadas de
        duração mais próxima e fica com a que mais bate. Uma troca feita pela pessoa vence.

        Sem o alinhador instalado não faz nada: a letra continua sendo escolhida pela duração
        quando alguém pedir."""
        if self.alignment is None or not self.alignment.enabled or self.vocals is None:
            return
        if meta.kind == "video":  # já é karaokê: a letra está no vídeo
            return
        if self._chosen_by_person(video_id):
            return
        artist, title = guess_artist_title(meta)
        try:
            ranked = self.client.rank(await self.client.search(artist, title), meta.duration_s)
        except httpx.HTTPError as exc:
            log.warning("%s: LRCLIB indisponível para a escolha automática: %s", video_id, exc)
            return
        records: dict[int, dict[str, Any]] = {}
        for record in ranked:
            rid = record.get("id")
            if record.get("syncedLyrics") and rid is not None and rid not in records:
                records[rid] = record
            if len(records) == MATCH_CANDIDATES:
                break
        if not records:
            return
        segments = await asyncio.to_thread(self.vocals.segments, video_id)
        if not segments:
            return

        candidates: dict[int, tuple[list[LineSpec], int]] = {}
        for rid, record in records.items():
            parsed = parse_lyrics(record["syncedLyrics"], "lrc")
            timed = [ln for ln in parsed.lines if ln.time_ms is not None]
            specs = [
                LineSpec(ln.text, ln.time_ms, timed[i + 1].time_ms if i + 1 < len(timed) else None)
                for i, ln in enumerate(timed)
            ]
            times = [s.start_ms for s in specs if s.text]
            estimate = estimate_offset(times, segments)
            candidates[rid] = (specs, estimate.offset_ms if estimate else 0)

        log.info("%s: comparando %d letras com a voz", video_id, len(candidates))
        scores = await asyncio.to_thread(self.alignment.score_candidates, video_id, candidates)
        if not scores:
            return
        best_id = max(scores, key=lambda rid: scores[rid])
        log.info("%s: notas das letras %s; escolhida %s", video_id, scores, best_id)
        self.cache.write_json(
            video_id,
            MATCH_FILE,
            {"version": MATCH_VERSION, "scores": {str(k): v for k, v in scores.items()}},
        )
        if self._chosen_by_person(video_id):  # a pessoa trocou enquanto comparava
            return
        lyrics = lyrics_from_record(video_id, records[best_id])
        info = lyrics.source_info.model_copy(  # type: ignore[union-attr]
            update={"chosen_by": "auto", "match_score": scores[best_id]}
        )
        lyrics = lyrics.model_copy(update={"source_info": info})
        self.cache.write_json(video_id, LYRICS_FILE, lyrics.model_dump(mode="json"))
        # Já deixa o alinhamento palavra por palavra da letra escolhida rodando.
        await self.with_auto_offset(lyrics)

    def _match_scores(self, video_id: str) -> dict[int, float]:
        data = self.cache.read_json(video_id, MATCH_FILE)
        if not isinstance(data, dict) or data.get("version") != MATCH_VERSION:
            return {}
        return {int(k): float(v) for k, v in data.get("scores", {}).items()}

    async def save_manual(self, video_id: str, content: str, fmt: str = "auto") -> Lyrics:
        parsed = parse_lyrics(content, fmt)
        lyrics = to_lyrics(video_id, LyricsSource.manual, parsed, content)
        base = self.cache.ensure_dir(video_id)
        (base / MANUAL_LYRICS_FILE).write_text(content, encoding="utf-8")
        self.cache.write_json(video_id, LYRICS_FILE, lyrics.model_dump(mode="json"))
        return await self.with_auto_offset(lyrics)

    async def options(
        self, video_id: str, meta: TrackMetadata, query_override: str | None = None
    ) -> LyricsOptions:
        """Letras disponíveis no LRCLIB, melhores primeiro, marcando a em uso.

        `query_override` é a pesquisa digitada pela pessoa (outro título/artista), usada no
        lugar do que foi deduzido do vídeo."""
        custom = (query_override or "").strip()
        artist, title = (None, custom) if custom else guess_artist_title(meta)
        query = f"{artist} {title}" if artist else title
        current = self._load_cached(video_id)
        selected_id = current.source_info.lrclib_id if current and current.source_info else None
        try:
            ranked = self.client.rank(await self.client.search(artist, title), meta.duration_s)
        except httpx.HTTPError as exc:
            return LyricsOptions(
                video_id=video_id,
                video_duration_s=meta.duration_s,
                query=query,
                options=[],
                error=f"LRCLIB indisponível: {exc}",
            )
        scores = self._match_scores(video_id)
        best_id = max(scores, key=lambda rid: scores[rid]) if scores else None
        options = []
        seen: set[int] = set()
        for record in ranked:
            rid = record.get("id")
            if rid in seen:
                continue
            seen.add(rid)
            info = source_info(record)
            delta = (
                round(abs(info.duration_s - meta.duration_s), 1)
                if info.duration_s and meta.duration_s
                else None
            )
            options.append(
                LyricsOption(
                    **info.model_dump(exclude={"match_score", "chosen_by"}),
                    preview=preview(record),
                    delta_s=delta,
                    match_score=scores.get(rid) if rid is not None else None,
                    best=(
                        rid == best_id
                        if best_id is not None
                        else bool(info.synced and delta is not None and delta <= BEST_DELTA_S)
                    ),
                    selected=rid is not None and rid == selected_id,
                )
            )
        shown = options[:MAX_OPTIONS]
        in_use = next((o for o in options[MAX_OPTIONS:] if o.selected), None)
        if in_use is not None:
            shown[-1] = in_use
        return LyricsOptions(
            video_id=video_id, video_duration_s=meta.duration_s, query=query, options=shown
        )

    async def use_lrclib_record(self, video_id: str, lrclib_id: int) -> Lyrics | None:
        """Troca a letra por um registro específico do LRCLIB, escolhido pela pessoa na lista."""
        record = await self.client.get_by_id(lrclib_id)
        if record is None:
            return None
        lyrics = lyrics_from_record(video_id, record)
        info = lyrics.source_info.model_copy(update={"chosen_by": "user"})  # type: ignore[union-attr]
        lyrics = lyrics.model_copy(update={"source_info": info})
        (self.cache.dir_for(video_id) / MANUAL_LYRICS_FILE).unlink(missing_ok=True)
        self.cache.write_json(video_id, LYRICS_FILE, lyrics.model_dump(mode="json"))
        return await self.with_auto_offset(lyrics)

    def clear_manual(self, video_id: str) -> None:
        base = self.cache.dir_for(video_id)
        (base / MANUAL_LYRICS_FILE).unlink(missing_ok=True)
        (base / LYRICS_FILE).unlink(missing_ok=True)
