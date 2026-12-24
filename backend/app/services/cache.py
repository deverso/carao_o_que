"""Cache de faixas processadas em data/cache/{video_id}/.

Layout:
    track.json         metadados; só é gravado quando a faixa fica pronta
    instrumental.wav   faixa sem voz
    vocals.wav         voz isolada (usada para a sincronia automática da letra)
    vocal_activity.json trechos com voz detectados
    cover.jpg          capa (thumbnail)
    source.*           áudio original baixado
    lyrics.json        letra resolvida (LRCLIB ou manual)
    lyrics.manual.txt  conteúdo bruto colado pelo usuário
"""

from __future__ import annotations

import json
import os
import shutil
from pathlib import Path

from app.models import TrackMetadata

INSTRUMENTAL = "instrumental.wav"
VOCALS = "vocals.wav"
COVER = "cover.jpg"
TRACK_FILE = "track.json"
LYRICS_FILE = "lyrics.json"
VIDEO = "video.mp4"
# Correção manual do tipo da faixa ("video" ou "separate"), mantida ao reprocessar.
KIND_FILE = "kind.json"
MANUAL_LYRICS_FILE = "lyrics.manual.txt"


class TrackCache:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.root.mkdir(parents=True, exist_ok=True)

    def dir_for(self, video_id: str) -> Path:
        return self.root / video_id

    def ensure_dir(self, video_id: str) -> Path:
        path = self.dir_for(video_id)
        path.mkdir(parents=True, exist_ok=True)
        return path

    def instrumental_path(self, video_id: str) -> Path:
        return self.dir_for(video_id) / INSTRUMENTAL

    def cover_path(self, video_id: str) -> Path:
        return self.dir_for(video_id) / COVER

    def media_path(self, video_id: str, kind: str) -> Path:
        """Arquivo que o player toca: o vídeo de karaokê (kind "video") ou o instrumental."""
        return self.video_path(video_id) if kind == "video" else self.instrumental_path(video_id)

    def is_ready(self, video_id: str) -> bool:
        """track.json gravado e o arquivo que o player toca para esse tipo de faixa existe.

        Uma faixa "separate" sem instrumental.wav (ou "video" sem video.mp4) não está pronta:
        some da busca e pode ser preparada de novo (`clear_partial` limpa os restos).
        """
        base = self.dir_for(video_id)
        track_file = base / TRACK_FILE
        if not track_file.is_file():
            return False
        try:
            data = json.loads(track_file.read_text(encoding="utf-8"))
            kind = data.get("kind", "separate") if isinstance(data, dict) else None
        except (OSError, ValueError):
            kind = None
        if not isinstance(kind, str):
            # track.json ilegível: `load` levanta o erro para quem chamou registrar.
            return (base / INSTRUMENTAL).is_file() or (base / VIDEO).is_file()
        return self.media_path(video_id, kind).is_file()

    def video_path(self, video_id: str) -> Path:
        return self.dir_for(video_id) / VIDEO

    def kind_override(self, video_id: str) -> str | None:
        data = self.read_json(video_id, KIND_FILE)
        return data.get("kind") if isinstance(data, dict) else None

    def reset(self, video_id: str, kind: str) -> None:
        """Apaga o preparo para refazer com outro tipo (guarda a correção e a letra manual)."""
        base = self.dir_for(video_id)
        if base.exists():
            for child in base.iterdir():
                if child.name in (MANUAL_LYRICS_FILE, LYRICS_FILE):
                    continue
                if child.is_dir():
                    shutil.rmtree(child, ignore_errors=True)
                else:
                    child.unlink(missing_ok=True)
        self.write_json(video_id, KIND_FILE, {"kind": kind})

    def load(self, video_id: str) -> TrackMetadata | None:
        if not self.is_ready(video_id):
            return None
        data = json.loads((self.dir_for(video_id) / TRACK_FILE).read_text(encoding="utf-8"))
        return TrackMetadata.model_validate(data)

    def save(self, meta: TrackMetadata) -> None:
        """Marca a faixa como pronta. Escrita atômica para não deixar JSON pela metade."""
        self.write_json(meta.video_id, TRACK_FILE, meta.model_dump(mode="json"))

    def write_json(self, video_id: str, name: str, data: object) -> None:
        target = self.ensure_dir(video_id) / name
        tmp = target.with_suffix(target.suffix + ".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, target)

    def read_json(self, video_id: str, name: str) -> object | None:
        path = self.dir_for(video_id) / name
        if not path.is_file():
            return None
        return json.loads(path.read_text(encoding="utf-8"))

    def clear_partial(self, video_id: str) -> None:
        """Remove restos de um processamento interrompido (mas preserva letra manual)."""
        base = self.dir_for(video_id)
        if not base.exists() or self.is_ready(video_id):
            return
        for child in base.iterdir():
            if child.name in (MANUAL_LYRICS_FILE, LYRICS_FILE, KIND_FILE):
                continue
            if child.is_dir():
                shutil.rmtree(child, ignore_errors=True)
            else:
                child.unlink(missing_ok=True)
