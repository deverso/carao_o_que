"""Volume percebido (loudness, LUFS) das faixas, para tocar todas no mesmo nível.

Cada música vem masterizada num volume. O preparo mede o loudness integrado (EBU R128,
pelo filtro `loudnorm` do ffmpeg) do que o player toca, o instrumental ou o vídeo de
karaokê, e calcula o ganho até o alvo. O pico verdadeiro limita o ganho, para não estourar.

A voz original separada pelo Demucs dá a proporção voz/instrumental da gravação: o
microfone mira o instrumental normalizado mais essa proporção. Vídeos de karaokê não têm
a voz separada; usam a média das outras músicas (ou um padrão) e um reforço limitado.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
import re
import shutil
import subprocess
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from app.models import TrackLoudness, TrackMetadata
from app.services.cache import INSTRUMENTAL, VOCALS, TrackCache

log = logging.getLogger(__name__)

LOUDNESS_FILE = "loudness.json"
# Versão do cálculo: mudar invalida o que está em disco.
LOUDNESS_VERSION = 1

TARGET_LUFS = -16.0
# Pico verdadeiro máximo depois do ganho (dBTP): margem para não distorcer.
PEAK_CEILING_DB = -1.0
MAX_CUT_DB = -20.0
MAX_BOOST_DB = 12.0
# Vídeo de karaokê é a mixagem original: mexe pouco para não descaracterizar.
VIDEO_MAX_BOOST_DB = 6.0
# Voz em relação ao instrumental (dB) quando não há voz original para medir.
DEFAULT_VOICE_RATIO_DB = -2.0
VOICE_RATIO_LIMIT_DB = 8.0


@dataclass(frozen=True)
class Measurement:
    lufs: float  # loudness integrado; -inf se for silêncio
    true_peak: float  # dBTP


Measure = Callable[[Path], Measurement]


def _number(value: object) -> float:
    try:
        return float(str(value))
    except ValueError:
        return -math.inf


def parse_loudnorm(stderr: str) -> Measurement:
    """Lê o JSON que o `loudnorm` imprime no fim do stderr."""
    match = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", stderr)
    if not match:
        raise RuntimeError("ffmpeg não devolveu a medição de loudness")
    data = json.loads(match.group(0))
    return Measurement(lufs=_number(data["input_i"]), true_peak=_number(data["input_tp"]))


def ffmpeg_measure(path: Path) -> Measurement:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg não encontrado no PATH")
    proc = subprocess.run(
        [
            ffmpeg,
            "-hide_banner",
            "-nostats",
            "-i",
            str(path),
            "-vn",
            "-af",
            f"loudnorm=I={TARGET_LUFS}:TP={PEAK_CEILING_DB}:print_format=json",
            "-f",
            "null",
            "-",
        ],
        capture_output=True,
        check=False,
        timeout=600,
    )
    stderr = proc.stderr.decode(errors="replace")
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg falhou ao medir {path.name}: {stderr[-500:]}")
    return parse_loudnorm(stderr)


def playback_gain(m: Measurement, max_boost: float = MAX_BOOST_DB) -> float:
    """Ganho (dB) até o alvo, sem passar do teto de pico nem dos limites."""
    if not math.isfinite(m.lufs):
        return 0.0
    gain = TARGET_LUFS - m.lufs
    if math.isfinite(m.true_peak):
        gain = min(gain, PEAK_CEILING_DB - m.true_peak)
    return round(max(MAX_CUT_DB, min(max_boost, gain)), 2)


def voice_ratio(vocals: Measurement, instrumental: Measurement) -> float | None:
    if not (math.isfinite(vocals.lufs) and math.isfinite(instrumental.lufs)):
        return None
    ratio = vocals.lufs - instrumental.lufs
    return round(max(-VOICE_RATIO_LIMIT_DB, min(VOICE_RATIO_LIMIT_DB, ratio)), 2)


class LoudnessService:
    def __init__(self, cache: TrackCache, measure: Measure = ffmpeg_measure) -> None:
        self.cache = cache
        self.measure = measure

    def cached(self, video_id: str) -> TrackLoudness | None:
        data = self.cache.read_json(video_id, LOUDNESS_FILE)
        if not isinstance(data, dict) or data.get("version") != LOUDNESS_VERSION:
            return None
        return TrackLoudness.model_validate(data["result"])

    def _average_ratio(self, skip: str) -> float | None:
        """Média da proporção voz/instrumental das músicas já medidas com voz original."""
        ratios: list[float] = []
        for child in self.cache.root.iterdir() if self.cache.root.exists() else []:
            if not child.is_dir() or child.name == skip:
                continue
            found = self.cached(child.name)
            if found and found.ratio_source == "original":
                ratios.append(found.voice_ratio_db)
        return round(sum(ratios) / len(ratios), 2) if ratios else None

    def compute(self, video_id: str) -> TrackLoudness | None:
        """Mede e guarda. Devolve None se a faixa não estiver pronta ou a medição falhar."""
        if not self.cache.is_ready(video_id):
            return None
        base = self.cache.dir_for(video_id)
        instrumental = base / INSTRUMENTAL
        video = self.cache.video_path(video_id)
        try:
            if instrumental.is_file():
                m = self.measure(instrumental)
                gain = playback_gain(m)
                ratio, ratio_source = None, "default"
                vocals = base / VOCALS
                if vocals.is_file():
                    ratio = voice_ratio(self.measure(vocals), m)
                    ratio_source = "original" if ratio is not None else "default"
                source = "instrumental"
            else:
                m = self.measure(video)
                gain = playback_gain(m, VIDEO_MAX_BOOST_DB)
                ratio, ratio_source = None, "default"
                source = "video"
        except Exception as exc:  # noqa: BLE001 - sem medição o player toca como está
            log.warning("%s: não foi possível medir o loudness: %s", video_id, exc)
            return None

        if ratio is None:
            average = self._average_ratio(video_id)
            ratio, ratio_source = (
                (average, "average") if average is not None else (DEFAULT_VOICE_RATIO_DB, "default")
            )
        played = m.lufs + gain if math.isfinite(m.lufs) else TARGET_LUFS
        result = TrackLoudness(
            target_lufs=TARGET_LUFS,
            measured_lufs=m.lufs if math.isfinite(m.lufs) else None,
            gain_db=gain,
            voice_ratio_db=ratio,
            voice_target_lufs=round(played + ratio, 2),
            source=source,
            ratio_source=ratio_source,
        )
        self.cache.write_json(
            video_id,
            LOUDNESS_FILE,
            {"version": LOUDNESS_VERSION, "result": result.model_dump(mode="json")},
        )
        return result

    async def get(self, video_id: str) -> TrackLoudness | None:
        """Do cache; músicas antigas são medidas na primeira vez que tocam."""
        return self.cached(video_id) or await asyncio.to_thread(self.compute, video_id)

    async def on_ready(self, video_id: str, meta: TrackMetadata) -> None:
        await asyncio.to_thread(self.compute, video_id)
