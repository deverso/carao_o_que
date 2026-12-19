# CLAUDE.md — Diretrizes para Claude Code

## Visão Geral
Este repositório implementa um Karaokê Local v1 (Frontend React/TS/Vite/Tailwind + Backend Python/FastAPI) com separação vocal de vídeos do YouTube, sincronização de letra em celular via LAN (WebSocket + QR Code), controles básicos de fila/playback no celular e captura de 2 microfones via Web Audio API.

## Regras de Trabalho Autônomo
1. Execute em fases curtas e verificáveis:
   - Fase 0: Estrutura do repo, configs, healthcheck.
   - Fase 1: Backend `yt-dlp` + cache + separação vocal + endpoint de letras (LRCLIB + override manual).
   - Fase 2: Player web com fundo de capa, fonte configurável, fila e relógio único de sincronização.
   - Fase 3: WebSocket LAN + QR Code + `/sync/:sessionId` (letra estilo Spotify + play/pause + fila).
   - Fase 4: Módulo de 2 microfones (Web Audio API, ganhos, mute, medidores, proteção contra feedback).
2. Após cada fase, rode typecheck, lint, testes e build. Corrija falhas antes de avançar.
3. Não invente APIs nem altere contratos de WebSocket/REST sem atualizar tipos compartilhados e testes.
4. **Pare e pergunte ao usuário apenas se houver:**
   - Falta de binário/dependência do sistema que exija escolha irreversível.
   - Conflito de porta/rede que impeça teste real.
   - Ambiguidade de produto que quebre os critérios do `SPEC.md`.
5. Registre decisões relevantes em `DECISIONS.md`.

## Comandos Esperados (Ajustar se a estrutura diferir)
- Frontend:
  - `npm run typecheck`
  - `npm run lint`
  - `npm test`
  - `npm run build`
- Backend:
  - `pytest`
  - `ruff check .` (ou linter configurado)

## Cuidados Técnicos Críticos
- **Áudio & Sync:** Nunca acoplar o avanço da letra a `setInterval` solto; usar o relógio do player + offset em ms.
- **2 Microfones:** Respeitar política de autoplay/gesture do browser para iniciar/resumir `AudioContext`; tratar falha de permissão ou ausência do segundo dispositivo sem derrubar o Mic 1.
- **LAN Sync:** Detectar IP IPv4 local automaticamente (com override por env var) para gerar o QR Code corretamente.