"""Configuração via variáveis de ambiente (prefixo KARAOKE_) ou arquivo .env."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="KARAOKE_", env_file=".env", extra="ignore")

    # Diretório do cache de faixas processadas (ignorado pelo Git).
    cache_dir: Path = REPO_DIR / "data" / "cache"
    # Origens liberadas para o frontend em desenvolvimento.
    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]

    # Separação vocal (Demucs).
    demucs_model: str = "htdemucs"
    # auto = CUDA se disponível, senão MPS (Apple), senão CPU.
    demucs_device: Literal["auto", "cuda", "mps", "cpu"] = "auto"
    # Tempo máximo da separação, em segundos (CPU pode levar vários minutos).
    demucs_timeout_s: int = 60 * 30

    # Alinhamento palavra por palavra com o modelo MMS (precisa do extra [alignment]).
    word_alignment: bool = True

    # Letras.
    lrclib_base_url: str = "https://lrclib.net"
    lrclib_timeout_s: float = 10.0
    http_user_agent: str = "cara_o_que/0.1 (karaoke local)"

    # Limite de duração aceito para um vídeo (evita baixar lives/mixes de horas).
    max_duration_s: int = 60 * 20

    # IP/hostname do PC na LAN para o QR Code. Vazio = detecta automaticamente.
    lan_host: str | None = None

    # Perfis de quem entra pelo celular (nome + foto). Vazio = `participants/` ao lado do cache.
    participants_dir: Path | None = None

    # Retorno de voz nativo: True troca o áudio por um seno simulado (testes, PC sem placa).
    voice_fake: bool = False

    # Vídeos de fundo do player (sem som, em ordem aleatória). Vazio = só a capa da música.
    background_playlist_url: str = (
        "https://www.youtube.com/playlist?list=PL4bkoEjjgOo1bXr29WolooAa_DTr3wW1a"
    )
    # Ids da playlist que não entram (o 22º, "Estrelas", é curto demais).
    background_exclude: list[str] = ["0RJQI3kznHs"]
    # Onde ficam os vídeos de fundo. Vazio = `backgrounds/` ao lado do cache.
    backgrounds_dir: Path | None = None

    @property
    def resolved_backgrounds_dir(self) -> Path:
        return self.backgrounds_dir or self.cache_dir.parent / "backgrounds"

    @property
    def resolved_participants_dir(self) -> Path:
        return self.participants_dir or self.cache_dir.parent / "participants"


@lru_cache
def get_settings() -> Settings:
    return Settings()
