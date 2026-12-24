"""Contratos REST compartilhados. Espelhados em frontend/src/api/types.ts."""

from __future__ import annotations

from enum import Enum
from typing import Literal

from pydantic import BaseModel, Field


class JobStatus(str, Enum):
    queued = "queued"
    downloading = "downloading"
    separating = "separating"
    ready = "ready"
    error = "error"


class TrackMetadata(BaseModel):
    video_id: str
    title: str
    artist: str | None = None
    track: str | None = None
    channel: str | None = None
    duration_s: float | None = None
    source_url: str
    # "separate": separa a voz e mostra a letra; "video": já é karaokê, só toca o vídeo.
    kind: str = "separate"


class TrackStatus(BaseModel):
    video_id: str
    status: JobStatus
    # 0.0–1.0 quando conhecido (download); None quando indeterminado (separação).
    progress: float | None = None
    message: str | None = None
    error: str | None = None
    cached: bool = False
    metadata: TrackMetadata | None = None
    audio_url: str | None = None
    cover_url: str | None = None
    # Vídeo de karaokê pronto (kind "video"): o player toca ele no lugar do instrumental.
    video_url: str | None = None


class TrackLoudness(BaseModel):
    """Nivelamento automático: ganho do player e alvo da voz do microfone."""

    target_lufs: float
    measured_lufs: float | None = None
    # Ganho a aplicar no instrumental (ou no vídeo de karaokê), em dB.
    gain_db: float
    # Voz original em relação ao instrumental, em dB (negativo = voz mais baixa).
    voice_ratio_db: float
    # Loudness que a voz do microfone deve ter na saída (LUFS ≈ dBFS RMS).
    voice_target_lufs: float
    source: Literal["instrumental", "video"]
    # De onde veio a proporção: voz original desta música, média das outras ou padrão.
    ratio_source: Literal["original", "average", "default"]


class ProcessRequest(BaseModel):
    url: str = Field(min_length=1)


# "aligning": letra colada sem tempos, sendo alinhada à voz em segundo plano;
# "align_failed": o alinhamento não deu certo. A fila do PC pula as duas, como "missing".
LyricsStatus = Literal["found", "missing", "pending", "aligning", "align_failed", "not_needed"]


class QueueItem(BaseModel):
    video_id: str
    # URL original, usada para reprocessar se o job se perder (backend reiniciado).
    url: str
    added_at: float
    # Quem pediu a música (perfil do celular); None se veio do PC.
    participant_id: str | None = None
    # Status atual do processamento; None se o backend ainda não conhece a faixa.
    track: TrackStatus | None = None
    # Letra da faixa pronta: "found", "missing" (LRCLIB não achou: a fila pula até alguém
    # escolher uma), "pending" (ainda buscando) ou "not_needed" (vídeo de karaokê).
    # None enquanto a faixa não está pronta.
    lyrics_status: LyricsStatus | None = None


class QueueResponse(BaseModel):
    # Cresce a cada mudança na fila (adicionar, remover, reordenar).
    version: int
    items: list[QueueItem]


class QueueAdd(BaseModel):
    url: str = Field(min_length=1)
    # Quem pediu a música (perfil criado no celular). Opcional.
    participant_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{12}$")


class QueueMove(BaseModel):
    delta: int = Field(ge=-1, le=1)


class Participant(BaseModel):
    id: str
    name: str
    created_at: float
    updated_at: float
    # Foto (selfie) reduzida no celular; None se ainda não tem.
    photo_url: str | None = None


class ParticipantInput(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    # Imagem como data URL (data:image/jpeg;base64,...), já reduzida no celular.
    photo: str | None = Field(default=None, max_length=4_000_000)


class ParticipantUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=40)
    photo: str | None = Field(default=None, max_length=4_000_000)


class SearchResult(BaseModel):
    video_id: str
    title: str
    channel: str | None = None
    duration_s: float | None = None
    thumbnail_url: str | None = None
    # True quando a faixa já foi processada (adicionar à fila é instantâneo).
    cached: bool = False


class SearchResponse(BaseModel):
    query: str
    # Faixas do cache que batem com a busca (todas, se a busca for vazia).
    cached: list[SearchResult] = Field(default_factory=list)
    # Resultados do YouTube, sem repetir os de `cached`.
    youtube: list[SearchResult] = Field(default_factory=list)
    youtube_error: str | None = None


class LyricWord(BaseModel):
    text: str
    start_ms: int
    end_ms: int


class LyricLine(BaseModel):
    # None quando a letra não é sincronizada (texto simples).
    time_ms: int | None
    text: str
    # Tempos por palavra (escala do LRC). Calculados na resposta, não gravados.
    words: list[LyricWord] | None = None


class LyricsSource(str, Enum):
    lrclib = "lrclib"
    manual = "manual"
    none = "none"


class LyricsSourceInfo(BaseModel):
    """Qual registro do LRCLIB virou a letra (para conferência)."""

    lrclib_id: int | None = None
    track_name: str | None = None
    artist_name: str | None = None
    album_name: str | None = None
    duration_s: float | None = None
    synced: bool = False
    # Quem escolheu: "auto" (comparando com a voz) ou "user" (troca manual na lista).
    chosen_by: str | None = None
    # Nota da comparação com a voz (log-prob médio do MMS; 0 é o máximo, ~-1 a -3 é bom).
    match_score: float | None = None


class LyricsOption(LyricsSourceInfo):
    preview: str | None = None  # primeiras linhas, para reconhecer a versão
    delta_s: float | None = None  # diferença de duração para o vídeo
    # A que mais bate com a voz (ou, sem essa comparação, sincronizada e com duração batendo).
    best: bool = False
    selected: bool = False


class LyricsOptions(BaseModel):
    video_id: str
    video_duration_s: float | None
    query: str
    options: list[LyricsOption]
    error: str | None = None


class Lyrics(BaseModel):
    video_id: str
    source: LyricsSource
    synced: bool
    offset_ms: int = 0
    lines: list[LyricLine]
    raw: str | None = None
    source_info: LyricsSourceInfo | None = None
    # Offset sugerido pela detecção de voz (mesma convenção do player:
    # positivo adianta a letra). None quando não deu para estimar.
    auto_offset_ms: int | None = None
    auto_offset_confidence: float | None = None
    # Origem dos tempos por palavra: "aligned" (modelo MMS), "aligning" (em andamento,
    # por ora vale a estimativa), "voice" (estimativa pela voz) ou "estimate" (sem voz).
    word_timing: str | None = None


class LyricsUpdate(BaseModel):
    content: str
    # auto detecta LRC pela presença de timestamps.
    format: str = Field(default="auto", pattern="^(auto|lrc|text)$")


class ToolStatus(BaseModel):
    available: bool
    version: str | None = None
    path: str | None = None
    detail: str | None = None


class SeparationStatus(BaseModel):
    demucs_available: bool
    torch_available: bool
    device: str | None = None
    gpu_name: str | None = None
    detail: str | None = None


class HealthResponse(BaseModel):
    status: str
    version: str
    yt_dlp: ToolStatus
    ffmpeg: ToolStatus
    separation: SeparationStatus
    cache_dir: str


class NetworkInfo(BaseModel):
    # IPv4 (ou hostname) pelo qual o celular alcança este PC na LAN; None se não detectado.
    lan_ip: str | None = None


class PlaybackReport(BaseModel):
    """O que o player do PC está tocando (enviado a cada mudança e a cada poucos segundos)."""

    video_id: str | None = None
    position_s: float = Field(default=0, ge=0)
    playing: bool = False
    # Offset total da letra no PC (automático + ajuste manual), para o celular bater com ele.
    offset_ms: int = 0


class PlaybackState(PlaybackReport):
    """Estado atual, com a posição já adiantada até o momento da resposta."""

    # False quando o PC parou de mandar notícias (aba fechada, sem rede).
    live: bool = False


class KindUpdate(BaseModel):
    """Corrige a detecção: "video" (já é karaokê) ou "separate" (separar a voz)."""

    kind: str = Field(pattern="^(video|separate)$")


class Melody(BaseModel):
    """Melodia da voz original: nota MIDI fracionária por quadro (None = sem voz)."""

    hop_ms: int
    notes: list[float | None]


class ScoreInput(BaseModel):
    video_id: str = Field(pattern=r"^[A-Za-z0-9_-]{11}$")
    score: int = Field(ge=0, le=100)
    participant_id: str | None = None


class ScoreEntry(BaseModel):
    id: str
    video_id: str
    title: str
    participant_id: str | None = None
    score: int
    created_at: float


class RankingEntry(BaseModel):
    """Melhor nota de cada participante (quem cantou sem perfil entra a cada vez)."""

    position: int
    entry_id: str
    participant_id: str | None = None
    name: str
    photo_url: str | None = None
    score: int
    title: str


class ScoreResult(BaseModel):
    entry: ScoreEntry
    # Posição de quem acabou de cantar no ranking.
    position: int
    ranking: list[RankingEntry]


class VoiceDevice(BaseModel):
    """Aparelho de som visto pelo retorno de voz nativo (WASAPI no Windows)."""

    name: str
    inputs: int
    outputs: int
    sample_rate: float
    default_input: bool = False
    default_output: bool = False


class VoiceDevices(BaseModel):
    available: bool
    # Por que não dá para usar (ex.: sounddevice não instalado).
    reason: str | None = None
    hostapi: str | None = None
    devices: list[VoiceDevice] = []


class VoiceInput(BaseModel):
    """Uma entrada do aparelho no modo nativo (interface de 2 canais: Mic 1 = esquerdo)."""

    on: bool = True
    gain_db: float = Field(default=0, ge=-24, le=24)


class VoiceParams(BaseModel):
    """Efeitos da voz no caminho nativo (os mesmos da UI do navegador)."""

    preset: str = Field(default="light", pattern="^(off|light|studio|stage)$")
    compressor: bool = True
    # Alvo de loudness da voz nesta música; None = sem nível automático.
    auto_target_db: float | None = None
    trim_db: float = Field(default=0, ge=-24, le=24)
    tune: bool = True
    tune_strength: float = Field(default=0.4, ge=0, le=1)
    # Entradas do aparelho somadas na voz, na ordem dos canais (sobram as que ele não tem).
    inputs: list[VoiceInput] = Field(
        default_factory=lambda: [VoiceInput(), VoiceInput()], max_length=2
    )


class VoiceStart(BaseModel):
    input_device: str | None = None
    output_device: str | None = None
    # Microfone exclusivo: menor atraso; o navegador deixa de conseguir abrir esse mic.
    exclusive_input: bool = True
    # Fone exclusivo: só se a música sair por outro aparelho (senão ela some do fone).
    exclusive_output: bool = False
    block_size: int = Field(default=256, ge=64, le=1024)
    params: VoiceParams = VoiceParams()


class VoiceLatency(BaseModel):
    input_ms: float
    block_ms: float
    buffer_ms: float
    tune_ms: float
    output_ms: float
    total_ms: float


class VoiceStatus(BaseModel):
    # off | starting | running | error
    state: str = "off"
    error: str | None = None
    mode: str | None = None
    input: str | None = None
    output: str | None = None
    sample_rate: int | None = None
    exclusive_input: bool = False
    exclusive_output: bool = False
    # Quantas entradas o mic aberto tem (2 numa interface de 2 canais).
    input_channels: int | None = None
    # Nível de cada entrada (dBFS, antes do ganho), para os medidores de Mic 1 / Mic 2.
    input_levels_db: list[float] = []
    # Nota cantada (MIDI, antes da afinação) para a pontuação; None em silêncio.
    note: float | None = None
    level_db: float | None = None
    latency: VoiceLatency | None = None
    # Cortes por falta de amostras no fone (sobe se o buffer estiver pequeno demais).
    underruns: int = 0
    # Fração do tempo do bloco gasto no processamento (1 = no limite).
    load: float = 0
    # Nota da melodia original para onde a afinação está puxando agora.
    reference: float | None = None


BackgroundStatus = Literal["disabled", "idle", "listing", "downloading", "done", "error"]


class BackgroundVideo(BaseModel):
    video_id: str
    url: str


class BackgroundList(BaseModel):
    """Vídeos de fundo do player (sem som), já baixados e prontos para tocar."""

    videos: list[BackgroundVideo]
    # Quantos a playlist tem, já sem os excluídos (0 enquanto não listou).
    total: int
    status: BackgroundStatus
    error: str | None = None
