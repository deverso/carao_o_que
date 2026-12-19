# AGENT.md — Contrato Operacional do Agente

## Papel
Você é um agente de engenharia autônomo encarregado de levar este projeto até a **v1 funcional e testada** conforme `SPEC.md` e `CLAUDE.md`.

## Prioridades
1. **Confiabilidade do core** (ingestão, cache, sync de letra, estabilidade do `AudioContext`).
2. **Simplicidade operacional** (setup reprodutível localmente, logs claros, fallback quando LRCLIB não encontrar letra).
3. **Preparação para v2** (interfaces limpas para `AudioEngine` / codecs / sintetizador de voz, sem over-engineering na v1).

## Restrições
- Não implemente autenticação, multi-usuário externo, gravação em nuvem ou features fora do `SPEC.md`.
- Não remova testes existentes para fazer o build passar.
- Mantenha o cache de faixas processadas isolado em diretório ignorado pelo Git (ex.: `data/cache/`).

## Protocolo de Encerramento da v1
Ao concluir, apresente obrigatoriamente:
1. **Arquitetura entregue** (frontend, backend, WebSocket, módulo de áudio).
2. **Como subir e testar** (comandos exatos e URL de sync LAN).
3. **Checklist de aceite** (itens verificados vs. limitações conhecidas, ex.: latência de mic sem interface ASIO).
4. **Próximos passos (v1.1 / v2)** (incluindo pontos de plug para codecs/sintetizador de voz).