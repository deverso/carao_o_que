# SPEC.md — Karaokê Local v1

## 1. Objetivo
Aplicativo web privado de karaokê rodando localmente no navegador, capaz de:
- Baixar o áudio e a capa de um vídeo do YouTube via backend local.
- Remover os vocais para gerar a faixa instrumental.
- Exibir a capa do vídeo como fundo inicial com fonte configurável (tamanho e cor).
- Sincronizar a letra estilo Spotify para um celular na mesma rede local (LAN) via QR Code + WebSocket, permitindo também controle básico de fila e play/pause pelo celular.
- Capturar simultaneamente até **2 microfones** no PC via Web Audio API na v1 (monitoração/roteamento simples, sem processamento pesado de estúdio).

## 2. Stack Definida
- **Frontend:** React + TypeScript + Vite + Tailwind CSS.
- **Backend:** Python + FastAPI + Uvicorn.
- **Ingestão e Separação:** `yt-dlp`, `ffmpeg`, separação vocal (ex.: Demucs, com fallback explícito se GPU/VRAM não estiver disponível).
- **Letras:** Consulta automática em base pública (LRCLIB) com fallback para colar/editar `.lrc` ou texto simples.
- **Tempo real (Sync LAN):** WebSocket (FastAPI) + geração de QR Code apontando para o IP local da máquina.

## 3. Escopo Funcional da v1
1. **Pipeline YouTube -> Instrumental:**
   - Input de URL do YouTube.
   - Download de áudio + thumbnail (capa) + metadados.
   - Separação vocal gerando `instrumental.wav` (e cache local por `video_id` para não reprocessar).
   - Status de progresso visível (baixando, separando, pronto, erro).
2. **Player Principal (Desktop/Navegador):**
   - Controles: Play, Pause, Seek, Volume, Mute, Offset de letra (ms).
   - Fundo: capa do vídeo (com escurecimento/overlay configurável para legibilidade).
   - Estilo da fonte: tamanho e cor configuráveis (persistidos localmente).
   - Fila de reprodução: adicionar, remover, reordenar, avançar automático.
3. **Letras Sincronizadas:**
   - Busca automática no LRCLIB.
   - Editor/colagem manual de `.lrc` ou texto simples quando não houver match.
   - Relógio único ancorado no áudio (`requestAnimationFrame` + `currentTime`) para evitar drift.
4. **Sync Celular (LAN + Controles):**
   - Tela `/sync/:sessionId` acessada via QR Code na mesma rede Wi-Fi.
   - Exibição da letra estilo Spotify (linha ativa em destaque, contexto anterior/próximo, auto-scroll suave).
   - Controles remotos básicos: Play, Pause, Pular faixa, Adicionar música à fila (URL/busca local).
5. **Entrada de 2 Microfones (PC):**
   - Enumeração de dispositivos via `navigator.mediaDevices.enumerateDevices()`.
   - Seleção independente para **Mic 1** e **Mic 2** (`deviceId`).
   - Web Audio API routing com ganho individual, mute individual e medidor de nível (VU/peak).
   - Aviso claro sobre feedback/latência (orientar uso de fones; toggle explícito de monitoração para evitar microfonia).

## 4. Fora de Escopo na v1
- Autenticação, multi-tenancy, billing ou exposição pública na internet.
- Salas remotas fora da LAN / WebRTC.
- Gravação multipista em nuvem.
- Separação de *backing vocals* avançada ou correção de afinação em tempo real.

## 5. Gancho de Arquitetura para v2
- Isolar o grafo de áudio em uma camada `AudioEngine` com interfaces plugáveis para:
  - `VocalEffectProcessor` (EQ, compressor, gate, reverb).
  - `CodecBridge` / `VoiceSynthesizerAdapter` (integração futura com codecs de áudio ou sintetizador de voz para clareza/qualidade).
- Manter contratos de eventos de estado (`PlaybackState`, `QueueState`, `LyricSyncState`) desacoplados da UI.

## 6. Critérios de Aceite da v1
- Processar 1 URL do YouTube (com cache) e tocar o instrumental com capa ao fundo.
- Alterar tamanho e cor da fonte e refletir no player e no celular.
- Conectar 1 celular via QR Code na LAN e ver a letra acompanhar o áudio com controle de play/pause e fila.
- Selecionar e monitorar 2 microfones simultaneamente no PC sem crash de `AudioContext`.
- Passar em typecheck, lint, testes unitários (parser LRC, fila, máquina de estados do sync) e build.