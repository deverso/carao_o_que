"""Perfis de quem entra pelo celular: nome + foto (selfie).

Layout em data/participants/{id}/:
    profile.json   id, nome, datas
    photo.jpg      foto (ou .png/.webp, conforme o que o celular mandou)

Ainda não há uso além de mostrar quem pediu cada música; o perfil fica pronto para
pontuação e afins.
"""

from __future__ import annotations

import base64
import binascii
import json
import os
import re
import secrets
import threading
import time
from pathlib import Path

from app.models import Participant

PROFILE = "profile.json"
MAX_PHOTO_BYTES = 2 * 1024 * 1024
_ID = re.compile(r"^[a-f0-9]{12}$")
_DATA_URL = re.compile(r"^data:(image/(?:jpeg|png|webp));base64,(.+)$", re.DOTALL)
_EXT = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
_MEDIA = {ext: media for media, ext in _EXT.items()}


class ParticipantNotFound(KeyError):
    pass


class InvalidPhoto(ValueError):
    pass


def _magic_ok(media: str, data: bytes) -> bool:
    if media == "image/jpeg":
        return data[:3] == b"\xff\xd8\xff"
    if media == "image/png":
        return data[:8] == b"\x89PNG\r\n\x1a\n"
    return data[:4] == b"RIFF" and data[8:12] == b"WEBP"


def decode_photo(data_url: str) -> tuple[str, bytes]:
    """Valida e decodifica `data:image/...;base64,...`. Devolve (media_type, bytes)."""
    match = _DATA_URL.match(data_url.strip())
    if not match:
        raise InvalidPhoto("a foto precisa ser JPEG, PNG ou WebP")
    media, payload = match.groups()
    try:
        data = base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise InvalidPhoto("foto corrompida") from exc
    if len(data) > MAX_PHOTO_BYTES:
        raise InvalidPhoto("foto grande demais (máx. 2 MB)")
    if not _magic_ok(media, data):
        raise InvalidPhoto("o conteúdo não é uma imagem válida")
    return media, data


def clean_name(name: str) -> str:
    return " ".join(name.split())[:40]


class ParticipantService:
    def __init__(self, root: Path) -> None:
        self.root = root
        self._lock = threading.Lock()

    def _dir(self, participant_id: str) -> Path:
        if not _ID.match(participant_id):
            raise ParticipantNotFound(participant_id)
        return self.root / participant_id

    def _photo_file(self, participant_id: str) -> Path | None:
        base = self._dir(participant_id)
        for ext in _MEDIA:
            path = base / f"photo.{ext}"
            if path.is_file():
                return path
        return None

    def _to_model(self, data: dict) -> Participant:
        pid = data["id"]
        photo = self._photo_file(pid)
        version = int(photo.stat().st_mtime) if photo else 0
        return Participant(
            id=pid,
            name=data["name"],
            created_at=data["created_at"],
            updated_at=data["updated_at"],
            # ?v= muda quando a foto muda, para o navegador não mostrar a antiga do cache.
            photo_url=f"/api/participants/{pid}/photo?v={version}" if photo else None,
        )

    def _read(self, participant_id: str) -> dict:
        path = self._dir(participant_id) / PROFILE
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise ParticipantNotFound(participant_id) from exc

    def _write(self, data: dict) -> None:
        base = self._dir(data["id"])
        base.mkdir(parents=True, exist_ok=True)
        tmp = base / (PROFILE + ".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, base / PROFILE)

    def _save_photo(self, participant_id: str, data_url: str) -> None:
        media, data = decode_photo(data_url)
        base = self._dir(participant_id)
        base.mkdir(parents=True, exist_ok=True)
        target = base / f"photo.{_EXT[media]}"
        tmp = base / "photo.tmp"
        tmp.write_bytes(data)
        for old in base.glob("photo.*"):
            if old not in (tmp, target):
                old.unlink(missing_ok=True)
        os.replace(tmp, target)

    def create(self, name: str, photo: str | None) -> Participant:
        name = clean_name(name)
        if not name:
            raise ValueError("informe o nome")
        if photo is not None:
            decode_photo(photo)  # valida antes de criar qualquer coisa
        now = time.time()
        with self._lock:
            pid = secrets.token_hex(6)
            while (self.root / pid).exists():
                pid = secrets.token_hex(6)
            data = {"id": pid, "name": name, "created_at": now, "updated_at": now}
            if photo is not None:
                self._save_photo(pid, photo)
            self._write(data)
        return self._to_model(data)

    def update(self, participant_id: str, name: str | None, photo: str | None) -> Participant:
        with self._lock:
            data = self._read(participant_id)
            if name is not None:
                cleaned = clean_name(name)
                if not cleaned:
                    raise ValueError("informe o nome")
                data["name"] = cleaned
            if photo is not None:
                self._save_photo(participant_id, photo)
            data["updated_at"] = time.time()
            self._write(data)
        return self._to_model(data)

    def get(self, participant_id: str) -> Participant:
        return self._to_model(self._read(participant_id))

    def exists(self, participant_id: str) -> bool:
        try:
            self._read(participant_id)
        except ParticipantNotFound:
            return False
        return True

    def photo(self, participant_id: str) -> tuple[Path, str]:
        self._read(participant_id)
        path = self._photo_file(participant_id)
        if path is None:
            raise ParticipantNotFound(participant_id)
        return path, _MEDIA[path.suffix.lstrip(".")]

    def list(self) -> list[Participant]:
        if not self.root.is_dir():
            return []
        found = []
        for path in self.root.iterdir():
            if path.is_dir() and _ID.match(path.name):
                try:
                    found.append(self.get(path.name))
                except ParticipantNotFound:
                    continue
        return sorted(found, key=lambda p: p.created_at)
