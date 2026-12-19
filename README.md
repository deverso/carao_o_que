# Karaokê Local (cara_o_que)

App web privado de karaokê rodando localmente. Especificação em `SPEC.md`, regras de trabalho em
`CLAUDE.MD` e `AGENT.md`, decisões em `DECISIONS.md`.

```
backend/    Python + FastAPI (yt-dlp, Demucs, LRCLIB)
frontend/   React + TypeScript + Vite + Tailwind CSS
data/cache/ faixas processadas (criado em tempo de execução, ignorado pelo Git)
```

## Pré-requisitos (Windows)

- Python 3.10 a 3.13 (`py --version`)
- Node.js 20+ (`node --version`)
- ffmpeg no PATH (`winget install Gyan.FFmpeg`, depois abra um terminal novo)
- Opcional: GPU NVIDIA com driver recente para a separação vocal rápida

## Backend

```powershell
cd D:\cara_o_que\backend
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e ".[dev]"

# Separação vocal. Com GPU NVIDIA, instale primeiro o PyTorch com CUDA:
#   pip install torch --index-url https://download.pytorch.org/whl/cu128
# Sem GPU, pule a linha acima (vai rodar na CPU, mais lento).
pip install -e ".[separation]"

# Opcional: destaque palavra por palavra com alinhamento preciso (modelo MMS,
# ~1,2 GB baixado na primeira vez; ~1–2 min por música na CPU, depois fica em cache).
# Com ele, letra colada em texto simples também fica sincronizada.
pip install -e ".[alignment]"

uvicorn app.main:app --reload --port 8000
```

Docs interativas da API: http://127.0.0.1:8000/docs

Checks: `ruff check .`, `ruff format --check .`, `pytest`

## Frontend

```powershell
cd D:\cara_o_que\frontend
npm install
npm run dev
```

Abra http://localhost:5173 (o Vite repassa `/api` e `/health` para o backend na porta 8000).

Checks: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`

## API (Fase 1)

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/health` | Status da API, yt-dlp (com runtime JS), ffmpeg e GPU/CPU da separação |
| POST | `/api/tracks/process` | `{"url": "..."}`. 202 se criou job, 200 se já estava em cache ou em andamento |
| GET | `/api/queue` | Fila compartilhada (PC e celulares), com o status de cada música. Guardada em `data/cache/queue.json` |
| POST | `/api/queue` | `{"url": "..."}`: põe no fim da fila e começa o preparo. Repetida não duplica |
| DELETE | `/api/queue/{video_id}` | Tira da fila |
| POST | `/api/queue/{video_id}/move` | `{"delta": -1 \| 1}`: sobe ou desce |
| POST | `/api/queue/{video_id}/retry` | Tenta preparar de novo depois de um erro |
| POST | `/api/participants` | `{"name": "...", "photo": "data:image/jpeg;base64,..."}`: perfil de quem entrou pelo celular. Guardado em `data/participants/{id}/` |
| GET | `/api/participants` / `/api/participants/{id}` | Lista os perfis / um perfil |
| PUT | `/api/participants/{id}` | Troca nome e/ou foto |
| GET | `/api/participants/{id}/photo` | A selfie |
| GET | `/api/search?q=...` | Busca pelo nome: músicas já processadas (cache) e resultados do YouTube. `q` vazio lista o cache |
| GET | `/api/tracks/{video_id}/status` | `queued`, `downloading`, `separating`, `ready` ou `error` |
| GET | `/api/tracks/{video_id}/audio` | `instrumental.wav` com suporte a `Range` (seek) |
| GET | `/api/tracks/{video_id}/cover` | Capa em JPEG |
| GET | `/api/tracks/{video_id}/lyrics` | Letra (manual > cache > LRCLIB). `?refresh=true` busca de novo |
| PUT | `/api/tracks/{video_id}/lyrics` | `{"content": "...", "format": "auto|lrc|text"}` |
| DELETE | `/api/tracks/{video_id}/lyrics` | Remove letra manual/cache |

Teste rápido no PowerShell com o backend rodando:

```powershell
$body = @{ url = "https://www.youtube.com/watch?v=VIDEO_ID" } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8000/api/tracks/process -ContentType "application/json" -Body $body
Invoke-RestMethod http://127.0.0.1:8000/api/tracks/VIDEO_ID/status   # repita até "ready"
Invoke-RestMethod http://127.0.0.1:8000/api/tracks/VIDEO_ID/lyrics
start http://127.0.0.1:8000/api/tracks/VIDEO_ID/audio
```

## Celular: QR Code e busca de músicas

Com backend e frontend rodando, a página inicial (http://localhost:5173) mostra um **QR Code**.
Aponte a câmera do celular (no mesmo Wi-Fi) e abra a tela `/remote`:

1. Copie o nome da música no SoundCloud e cole na busca.
2. A lista mostra, enquanto você digita, primeiro as músicas já preparadas e depois os vídeos do YouTube com nome parecido (capa, título, canal e duração).
3. Toque em **Adicionar**: o backend baixa o áudio e separa os vocais (`/api/tracks/process`) e a tela mostra o andamento até ficar **pronta**.

Se o celular não abrir a página: confira o Wi-Fi, libere o Node.js no Firewall do Windows (rede privada) e,
se o QR Code sair com o IP errado (VPN, WSL, várias placas de rede), defina `KARAOKE_LAN_HOST` em `backend/.env`.

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/api/network` | `{"lan_ip": "192.168.0.10"}`: IP do PC na rede (ou `KARAOKE_LAN_HOST`); `null` se não detectado |

## Retorno de voz nativo (baixa latência, experimental)

O retorno da voz pelo navegador soma uns 40–80 ms no Windows. No **Modo nativo** o backend abre
um processo de áudio que capta o mic e toca a voz no fone direto pelo WASAPI, com os mesmos
efeitos (compressor, volume automático, reverb/eco e afinação suave). A pontuação continua
funcionando e os medidores de atraso mostram cada etapa do caminho nativo.

```powershell
cd D:\cara_o_que\backend
.\.venv\Scripts\Activate.ps1
pip install -e ".[voice]"
uvicorn app.main:app --reload --port 8000
```

No player: marque **Modo nativo (baixa latência)**, escolha Mic e Fone e clique em
**Ligar microfone**. Mic e fone precisam estar na mesma taxa (ex.: 48 kHz, em Painel de Som →
Propriedades → Avançado). **Mic exclusivo** dá o menor atraso (outros programas não conseguem
usar o mic enquanto estiver ligado). **Fone exclusivo** só se a música sair por outro aparelho,
senão ela some do fone. Se aparecerem cortes, aumente o bloco (256 → 512).

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/api/voice/devices` | Aparelhos que o modo nativo enxerga (ou por que não está disponível) |
| POST | `/api/voice` | Liga com `{input_device, output_device, exclusive_input, exclusive_output, block_size, params}` |
| PUT | `/api/voice/params` | Troca os efeitos sem religar |
| GET | `/api/voice` | Estado, nota cantada, nível e latência por etapa |
| DELETE | `/api/voice` | Desliga |

## Configuração

Variáveis com prefixo `KARAOKE_` (ou `backend/.env`, veja `backend/.env.example`):
`KARAOKE_CACHE_DIR`, `KARAOKE_DEMUCS_MODEL`, `KARAOKE_DEMUCS_DEVICE` (`auto|cuda|mps|cpu`),
`KARAOKE_DEMUCS_TIMEOUT_S`, `KARAOKE_MAX_DURATION_S`, `KARAOKE_LRCLIB_BASE_URL`, `KARAOKE_LAN_HOST`, `KARAOKE_PARTICIPANTS_DIR`, `KARAOKE_VOICE_FAKE` (modo nativo com áudio simulado).
