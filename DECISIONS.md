# DECISIONS.md

Registro de decisões relevantes. Mais recentes no fim.

## 2026-12-19 — Fase 0 e Fase 1

1. **Monorepo com `backend/` e `frontend/` independentes.** Cada lado tem suas próprias
   ferramentas (`pyproject.toml` / `package.json`). Sem orquestrador de monorepo na v1.
2. **Contratos compartilhados por espelho manual.** `backend/app/models.py` (Pydantic) é a fonte;
   `frontend/src/api/types.ts` espelha. Mudou um, muda o outro e os testes (regra do CLAUDE.MD).
3. **Proxy do Vite** para `/api` e `/health` → backend em `127.0.0.1:8000`. O frontend usa URLs
   relativas, então não há CORS no desenvolvimento e o celular (Fase 3) acessa tudo pela porta do
   Vite. CORS fica liberado para `localhost:5173` caso o frontend chame o backend direto.
4. **Cache em `data/cache/{video_id}/`** na raiz do repo (configurável). Uma faixa só conta como
   cache hit quando `track.json` **e** `instrumental.wav` existem; `track.json` é escrito por
   último e de forma atômica. Diretórios parciais são limpos antes de reprocessar, preservando a
   letra manual.
5. **Jobs em memória + `asyncio.Lock` (uma faixa por vez).** Demucs ocupa a GPU/CPU inteira;
   paralelizar só pioraria. O estado em andamento se perde ao reiniciar o backend, mas o cache
   pronto persiste. Máquina de estados explícita (`ALLOWED_TRANSITIONS` em `jobs.py`), com
   `error -> queued` para nova tentativa.
6. **Demucs via subprocesso (`python -m demucs --two-stems vocals`).** Isola a memória de GPU e
   permite repetir na CPU se a GPU falhar (ex.: falta de VRAM), com log de aviso. Dispositivo
   `auto` = CUDA > MPS > CPU. Modelo padrão `htdemucs`. Demucs ≥ 4.1 (não depende mais de
   torchaudio para salvar WAV). Fica num extra opcional `[separation]` porque o PyTorch é pesado e
   a versão com CUDA precisa ser instalada do índice do PyTorch.
7. **`yt-dlp[default,deno]`.** O YouTube passou a exigir um runtime JavaScript para extrair os
   formatos; o extra `deno` instala o binário via pip. `node` também é aceito como alternativa.
   O `/health` informa qual runtime foi encontrado.
8. **Áudio servido como WAV com `FileResponse`.** O Starlette responde `Range` com 206, o que
   basta para seek no `<audio>`. WAV é grande mas é tráfego local; converter para Opus/MP3 fica
   para depois se a LAN do celular precisar.
9. **Letras: manual > cache > LRCLIB.** Busca `/api/get` (artista + título + duração) e cai para
   `/api/search`, preferindo letra sincronizada com duração a ±10 s. Artista/título vêm dos campos
   `artist`/`track` do yt-dlp ou do padrão "Artista - Título" com limpeza de sufixos
   ("Official Video" etc.). Falha de rede não é gravada em cache.
10. **Parser LRC próprio** (`app/lrc.py`): múltiplos timestamps por linha, frações de 1–3
    dígitos, `[offset:]` aplicado, tags de palavra removidas, fallback para texto simples.
11. **Limite de duração (20 min por padrão)** para evitar baixar lives ou mixes por engano.
12. **Ferramentas:** ruff (lint + format) e pytest com pytest-asyncio; ESLint (flat config) +
    typescript-eslint, Prettier, Vitest + Testing Library, Tailwind v4 via `@tailwindcss/vite`.

## 2026-12-19 — Sincronia automática da letra

13. **Offset automático pela voz.** O Demucs passa a guardar `vocals.wav`. Em faixas antigas, a voz é
    estimada por `source − instrumental`. A atividade vocal é detectada por energia (RMS em
    janelas de 20 ms, limiar adaptativo) e guardada em `vocal_activity.json`. O offset é o
    deslocamento (±20 s, passo de 20 ms) que melhor encaixa as 10 primeiras linhas do LRC nos
    inícios de trechos de voz (só o começo, porque a letra do LRCLIB pode ser de outra versão,
    como estúdio x ao vivo), tolerante a ad-libs e frases extras. Abaixo de 30% de encaixe, não
    sugere nada. O valor é calculado a cada GET/PUT de letra (barato depois do primeiro cálculo)
    e não é gravado no `lyrics.json`. No player, o ajuste manual (− / +) soma por cima.
    `numpy` virou dependência base.

## 2026-12-19 — Destaque palavra por palavra

14. **Duas camadas de tempo por palavra.** A estimativa leve (`word_timing.py`) reparte as
    palavras de cada linha por sílabas dentro dos trechos com voz; sempre disponível. O
    alinhamento preciso (`word_alignment.py`) usa o modelo MMS de alinhamento forçado
    (`MahmoudAshraf/mms-300m-1130-forced-aligner`, wav2vec2 multilíngue) via `transformers`.
    O `torchaudio` (que tem o MMS_FA pronto) ficou de fora porque parou na 2.11 e não roda com
    o torch 2.16; o Viterbi CTC foi implementado em numpy. Cada linha é alinhada numa janela
    em volta do tempo esperado (−2,5 s / +2 s), em ordem, sem voltar antes da linha anterior,
    o que também corrige derivas de letras de outra versão. Roda em segundo plano (uma música
    por vez), guarda em `word_alignment.json` (chave = letra + offset) e, enquanto isso ou se
    uma linha falhar, vale a estimativa leve. Extra opcional `[alignment]`;
    `KARAOKE_WORD_ALIGNMENT=false` desliga.
15. **Letra em texto simples.** Com o alinhador instalado, letra sem tempos é alinhada inteira
    sobre a faixa de voz inteira (emissões em janelas de 30 s com 2 s de contexto) e vira
    sincronizada, com tempos de linha e de palavra. Sem o alinhador, continua sem sincronia.

## 2026-12-19 — Busca de músicas pelo nome

16. **Busca no lugar do campo de URL.** `GET /api/search?q=` junta as faixas já processadas que
    batem com a busca (título/artista/canal, sem acento e sem diferenciar maiúsculas, todas as
    palavras precisam aparecer) com o `ytsearch8:` do yt-dlp em modo `extract_flat` (só a
    página de resultados, sem abrir cada vídeo). O cache vem primeiro e não se repete na lista
    do YouTube; resultado do YouTube já processado com outro nome vem marcado "Em cache". Os
    resultados do YouTube ficam 10 min em memória por busca. Se o YouTube falhar, o cache
    ainda aparece, com um aviso. No frontend, debounce de 350 ms, teclado (↑ ↓ Enter Esc) e,
    com o campo vazio e focado, a lista das músicas já processadas. Colar uma URL continua
    indo direto para a fila.

## 2026-12-19 — QR Code e tela do celular

17. **Tela do celular em `/remote`, sem roteador.** `main.tsx` escolhe a página pelo caminho. A
    `/sync/:sessionId` da Fase 3 (letra + controles) deve absorver essa tela. Ela usa a mesma
    `GET /api/search` da página inicial (músicas em cache primeiro, depois YouTube); resultados
    do YouTube acima de `max_duration_s` são descartados, porque o `/process` os recusaria.
18. **SoundCloud é só a origem do texto**: a pessoa copia o nome de lá e cola na busca. Nenhuma
    consulta ao SoundCloud.
19. **IP da LAN no backend, QR Code no frontend.** `GET /api/network` usa um socket UDP
    "conectado" (só escolhe a interface da rota padrão; não envia pacote), com fallback para o
    hostname e override `KARAOKE_LAN_HOST`. O frontend monta `protocolo://IP:porta/remote` com a
    porta de `window.location` (a do Vite, que já usa `host: true` e repassa `/api`) e desenha o
    QR com `qrcode.react`.
20. **(Substituída pela 22.) Adicionar música no celular = `POST /api/tracks/process`** + consulta de
    `/api/tracks/{id}/status` a cada 1,5 s até `ready`/`error`.

## 2026-12-19 — Escolha da letra ao enfileirar

21. **Lista de letras por música.** `GET /api/tracks/{id}/lyrics/options` lista os registros do
    LRCLIB (busca por artista + título), ordenados: sincronizadas com duração a até 5 s do vídeo
    ("Melhor escolha"), depois as demais sincronizadas, depois só texto, cada grupo pela
    diferença de duração. `PUT /api/tracks/{id}/lyrics/lrclib/{lrclib_id}` troca a letra. A
    escolha automática usa a mesma ordem. Ao adicionar uma música, a lista abre no item da fila.

## 2026-12-19 — Fila compartilhada no backend

22. **A fila saiu do localStorage e foi para o backend.** Cada navegador tinha a sua fila, então
    o que era adicionado pelo celular não aparecia no PC e sumia ao recarregar. Agora
    `/api/queue` guarda a fila em memória e em `data/cache/queue.json` (escrita atômica; arquivo
    ilegível = fila vazia), e cada item vem com o status do preparo. PC e celulares consultam
    `GET /api/queue` a cada 2 s (1,5 s no celular) e na volta para a aba; uma resposta antiga
    nunca sobrescreve uma mais nova. Polling em vez de WebSocket por ser simples e já cobrir o
    andamento do preparo; o WebSocket da Fase 3 pode substituir. Ao reiniciar o backend, uma
    música da fila que não estava pronta é reenviada para o preparo. A fila antiga do
    localStorage é levada para o backend uma vez e apagada.


## 2026-12-19 — Letra escolhida pela voz

23. **A letra é escolhida comparando as candidatas com a voz.** Logo depois da separação, em
    segundo plano, as até 3 letras sincronizadas do LRCLIB de duração mais próxima são alinhadas
    com o MMS em 8 trechos espalhados (cada uma com o seu offset automático). A nota é a mediana
    do log-prob médio por caractere; fica a maior. Rápido porque só alinha os trechos, e o
    alinhamento completo da escolhida já começa em seguida. A lista não abre mais sozinha: é
    só para trocar ("Trocar letra"), e a troca da pessoa (`chosen_by: "user"`) nunca é
    desfeita. Sem o alinhador instalado, continua a escolha pela duração. A caixa de debug do
    LRCLIB foi removida.

## 2026-12-19 — Vídeos que já são karaokê

24. **Vídeo de karaokê toca como está.** Se o título tem "karaokê", "videokê", "playback",
    "sing along", "off vocal" ou "instrumental com letra", o preparo baixa o vídeo (MP4 até
    1080p) e pula separação, letra e alinhamento (`kind: "video"`, `video_url`). "Instrumental"
    sozinho não conta, porque costuma vir sem letra na tela. A detecção erra às vezes, então a
    fila do PC tem "É karaokê" / "Separar voz", que refaz o preparo com o outro tipo e guarda a
    correção (`kind.json`). No celular, "Ver letra atual" avisa que a letra está no telão.

## 2026-12-19 — Microfone no PC

25. **Um microfone pela Web Audio, com presets.** O PC abre um microfone (USB, escolhido na
    barra do player) com `echoCancellation`, `noiseSuppression` e `autoGainControl` desligados,
    para a menor latência, e toca a voz nas caixas junto com o instrumental. Os efeitos são
    presets fixos (Desligado, Leve, Estúdio, Show) de reverb e eco, mais um compressor
    automático que pode ser desligado. Instrumental e microfone têm sliders separados. Tudo fica
    no `localStorage`. Interface de som, vários microfones e pontuação ficam para depois.

## 2026-12-19 — Volume automático

26. **Músicas a -16 LUFS e voz na proporção da gravação.** O preparo mede o loudness
    (`loudnorm` do ffmpeg) do instrumental, da voz do Demucs ou do áudio do vídeo de karaokê
    (`loudness.json`; músicas antigas são medidas no primeiro play). O player aplica o ganho
    até -16 LUFS pelo Web Audio, sem passar de -1 dBTP; vídeo de karaokê só sobe até +6 dB.
    O microfone tem um nível automático que mira o instrumental normalizado mais a proporção
    voz/instrumental da gravação original (vídeos usam a média das outras músicas, ou -2 dB).
    Um limitador na saída segura a soma. Os sliders viram ajuste fino em dB, salvo por música,
    e "Volume automático" desliga tudo isso.

## 2026-12-19 — Perfil de quem entra pelo celular

27. **Nome + selfie ao abrir o `/remote`.** Pedido uma vez e lembrado no aparelho
    (`localStorage`, só o id e o nome); se o perfil sumiu do backend, pede de novo. A foto vem de
    `<input type="file" accept="image/*" capture="user">`, porque o app abre por http na rede
    local e o iPhone não libera `getUserMedia` fora de https. A imagem é reduzida no celular
    (lado maior de 512 px, JPEG 0,85, uns 30–80 KB) e vai como data URL num JSON, sem depender
    de `python-multipart`. O backend valida tipo e conteúdo (JPEG/PNG/WebP, máx. 2 MB) e guarda
    em `data/participants/{id}/` (`profile.json` + `photo.*`), fora do cache de faixas e do Git.
    Ids aleatórios de 12 hex. A música posta na fila pelo celular guarda o `participant_id`
    (ignorado se o perfil não existe), pronto para mostrar quem canta e pontuar depois.

## 2026-12-19 — Fim dos vídeos de karaokê

27. **Vídeo de karaokê termina sem nota.** Sem a voz original separada, não há com o que
    comparar. No fim do vídeo aparece uma tela com a foto e o nome de quem pediu a música
    (perfil do celular) e uma frase sorteada (`scoring/phrases.ts`), sem repetir a anterior.

## 2026-12-19 — Pontuação

28. **Nota comparando o microfone com a melodia da voz original.** Depois da separação o
    backend extrai a melodia da voz do Demucs pelo YIN em numpy (`melody.json`, nota MIDI a
    cada 20 ms; músicas antigas no primeiro play). O PC detecta a nota do microfone com o mesmo
    método, 20 vezes por segundo. Dificuldade tolerante: afinação sem oitava (até 1 semitom
    vale tudo e errar ainda dá 1/4 por cantar na hora), janela de -200 a +100 ms, ritmo pelas
    pausas entre frases, e bônus de nota sustentada e combo (até +5 cada). Cada pausa de 600 ms
    dá "Perfeito!", "Bom" ou "Quase" no topo. No fim, a nota de 0 a 100 e o pódio da noite
    (`scores.json`, melhor nota de cada participante). Sem microfone ligado em pelo menos 20%
    da voz, não há nota. A voz original passando pelo próprio detector tira 100.

## 2026-12-19 — Afinação suave (experimental, branch separada)

29. **Correção de pitch parcial num AudioWorklet.** Fica entre o compressor e o nível automático;
    a pontuação continua ouvindo a voz antes da correção. Detecção por YIN (janela de ~43 ms
    reduzida para ~24 kHz, a cada 10 ms). O alvo é a nota da melodia de referência (voz original
    do Demucs) na oitava de quem canta; sem referência (vídeo de karaokê, pausa) ou se a pessoa
    estiver a mais de 2 semitons dela, vale o semitom mais próximo. Corrige só 40% da distância
    (ajustável de 10% a 80%), sobre a altura média (média de 60 ms, preserva o vibrato) e chegando
    aos poucos (120 ms). O deslocamento usa duas cabeças de leitura numa linha de atraso de ~21 ms
    com crossfade seno²: latência média de ~11 ms e ~2,5% de um núcleo. Com correção abaixo de
    3 cents, sai a voz sem processar (mesmo atraso), para não colorir o som. Precisa de contexto
    seguro (o PC abre pelo localhost); se o AudioWorklet não carregar, a voz segue sem afinação.


## 2026-12-19 — Fila automática

29. **A fila anda sozinha.** Música pontuada: nota subindo de 0 (rápido, desacelerando no fim)
    por 15 s, ranking por 20 s, e a próxima da fila começa. Vídeo de karaokê: a frase por 15 s
    e a próxima. Sem nota (microfone desligado), vai direto. As telas têm uma barra enchendo
    no topo; "Próxima música" adianta e "Ficar nesta música" para a contagem. A música que
    acabou sai da fila (continua no cache para pedir de novo).

## 2026-12-19 — Retorno de voz nativo (experimental, branch separada)

30. **A voz pode sair por um processo nativo em vez do navegador.** No Chrome, o retorno da voz
    soma buffer do navegador, resampling e o caminho compartilhado do Windows. O "Modo nativo"
    liga `python -m app.voice.engine`, processo filho do backend (separado para não disputar o
    GIL com o servidor e o Demucs, com prioridade alta no Windows), que abre mic e fone pelo
    PortAudio/WASAPI (`sounddevice`, extra `[voice]`) com blocos de 128, 256 ou 512 amostras.
    O mic abre em modo exclusivo (se falhar, cai para compartilhado e avisa); o fone, por padrão,
    compartilhado com buffer mínimo, para a música do navegador continuar saindo nele. Mic e fone
    USB têm relógios diferentes: entre os dois fica uma folga de 2 blocos, que descarta o excesso
    se o mic andar mais rápido e espera encher de novo se o fone andar mais rápido.
    A cadeia é a mesma do navegador, em numpy por bloco: passa-altas de 90 Hz, compressor,
    nível automático, afinação suave (mesmo algoritmo do AudioWorklet), reverb por convolução
    particionada e eco, em ~0,8 ms por bloco de 5 ms. O backend manda a nota da melodia a cada
    20 ms (posição informada pelo PC + `melody.json`); a UI lê nota, nível e latência a cada
    50 ms, e a pontuação usa a nota antes da correção. Fechar a aba desliga a voz; se a página
    parar de ler por 90 s, ela desliga também (eram 5 s, mas o Chrome segura os timers de uma
    janela escondida e a voz caía no meio da música). Se o backend desligar a voz com o mic
    ainda ligado na página, a página religa sozinha. Ligar e desligar são serializados, e o
    processo é morto com os filhos (no Windows o python.exe do venv é um lançador). Com o modo
    nativo ligado, o navegador não abre o microfone.

## 2026-12-23 — Interface de áudio de 2 canais no modo nativo

31. **Cada entrada da interface é um microfone.** Interfaces USB de 2 canais (testado com a
    Soundvoice Delphi-02, que o Windows chama de "HD-II") entregam os dois microfones como uma
    entrada estéreo: Mic 1 no canal esquerdo, Mic 2 no direito. O modo nativo fazia a média dos
    canais, o que baixava a voz em 6 dB e somava o chiado da entrada vazia (~−64 dBFS). Agora a
    voz é a soma das entradas, cada uma com liga/desliga e ganho próprios (−12 a +12 dB na UI,
    `VoiceParams.inputs`), que mudam sem religar o áudio; o status traz o nível de cada entrada
    antes do ganho (`input_levels_db`) para os medidores de Mic 1 e Mic 2. Os dois microfones
    passam pela mesma cadeia de efeitos e a pontuação usa a nota da soma: separar a pontuação
    por cantor fica para depois. Montagem testada: interface com monitoramento direto e
    loopback desligados, saída principal (P10) no canal MIC 1 da caixa ativa com o volume do
    canal baixo, voz e música saindo pelo mesmo aparelho em WASAPI compartilhado (atraso
    estimado de ~46 ms com bloco de 256).
    Testado com 2 microfones: cada entrada aparece só no seu medidor (a outra fica no ruído).

## 2026-12-23 — Anúncio falado da próxima música

32. **O PC fala quem é a próxima pessoa, durante o ranking.** "Próxima música {faixa}, artista
    da vez {nome}" sai quando a tela de ranking aparece (ou a tela final do vídeo de karaokê,
    que não tem ranking), uma vez por exibição e só se houver próxima na fila. Quando não há
    tela nenhuma (microfone desligado ou backend fora), sai na hora em que a fila anda, para
    ninguém ficar sem ser chamado. O gatilho é chamado na transição de tela, fora de efeitos do
    React: re-render e a consulta da fila não repetem. "Ficar nesta música" corta a fala.
    Usa a `speechSynthesis` do navegador (sem contrato novo no backend): voz pt-BR, de
    preferência local (no Windows, Maria/Daniel), senão outra voz em português; sem a API ou
    sem voz em português, não fala. O nome vem do perfil (`GET /api/participants/{id}`); se não
    houver participante, o perfil não existir ou demorar mais de 1,5 s, a frase sai sem
    "artista da vez". A música usa o campo `track` do YouTube, senão o título do vídeo.
    Durante a fala, todos os players abaixam 14 dB (rampa no ganho do Web Audio) e voltam no
    fim; no ranking a música já acabou, então isso só pesa no caso sem tela; se o navegador não
    avisar o fim, voltam em 15 s. A voz do microfone não é abaixada (o modo nativo nem passa
    pelo navegador). A opção "Anunciar a próxima música", ao lado da fila, fica no
    `localStorage` (`karaoke.announce.v1`) e vem ligada.
    Nas telas de nota, ranking e final do vídeo, o canto superior direito (onde fica o QR Code
    em tela cheia) mostra "Próxima" com a faixa e "Canta: {nome}" (sem participante, só a
    faixa), com ou sem tela cheia. O QR não fica ao lado: essas telas cobrem o player inteiro e
    já escondiam o QR, e o cartão sozinho fica legível de longe. Com a fila vazia, o canto
    continua como antes (sem nada por cima da tela). O cartão aparece mesmo com o anúncio
    desligado. Número 32 porque o 31 está numa branch ainda aberta.

## 2026-12-24 — Música sem letra fica na fila, mas é pulada

33. **Sem letra, a fila pula até alguém pesquisar.** O item da fila (`GET /api/queue`) ganhou
    `lyrics_status`: `found`, `missing` (o LRCLIB não achou nada), `pending` (ainda buscando)
    ou `not_needed` (vídeo de karaokê); `null` enquanto a faixa não está pronta. Para a fila
    saber disso antes de tocar, a consulta da fila dispara a busca da letra em segundo plano
    para faixas prontas sem `lyrics.json` (uma por vez por faixa; com o LRCLIB fora, tenta de
    novo depois de 60 s). Só `missing` é pulada: `pending` toca, para uma busca lenta não
    travar a fila. Quando a fila anda, `nextPlayable()` escolhe a próxima música que não está
    `missing`; a sem letra continua no lugar e volta a tocar assim que tiver letra (letra
    escolhida no LRCLIB ou escrita à mão grava `lyrics.json` com linhas, e a próxima consulta
    já mostra `found`). O anúncio falado e o cartão "Próxima" do ranking usam a mesma função,
    então apontam para a música que vai tocar de fato. "Ouvir" continua liberado para a
    música sem letra: tocar na mão é escolha de quem clicou, e é por lá que dá para colar a
    letra no editor do player.
    A pesquisa usa a lista de letras que já existia (`LyricsPicker`, em "Trocar letra"), agora
    com um campo livre "Artista e nome da música" que manda `GET /lyrics/options?q=...`
    (opcional, até 200 caracteres; vazio volta ao título deduzido do vídeo). A lista aparece
    nos dois lugares em que já estava: na fila do PC (a marca "sem letra — pesquisar" abre a
    lista) e na fila do celular (`/remote`, botão "Pesquisar letra" e aviso de que a música é
    pulada). Não há uma tela `/sync` separada: o celular é o `/remote`.

## 2026-12-24 — Letra colada só entra na vez depois de alinhada

34. **Letra sem tempos alinha em segundo plano e a fila espera.** Colar a letra em texto
    (sem tempos) dispara o alinhamento da letra inteira sobre a voz separada (`align_full`).
    Ele falhava sempre em músicas inteiras: no caminho de volta do Viterbi, `s -= back[t, s]`
    com `back` em `int8` vira `int8` no NumPy 2 e estoura acima de 127 estados (uma música tem
    milhares), então a tela ficava parada em "alinhando palavras…" e depois só com o texto.
    Corrigido com `int(...)` e um teste com 601 estados.
    Agora a consulta da fila também dispara esse alinhamento (o mesmo job que a tela da letra
    dispara, um por letra, com início atômico) e `lyrics_status` ganhou `aligning` (alinhando
    em segundo plano) e `align_failed` (não alinhou). As duas são puladas como `missing`: a
    música fica no lugar, marcada "alinhando letra…" ou "letra sem tempo — pesquisar", e
    entra na vez quando o alinhamento termina (`found`), sem ninguém precisar ficar na tela.
    Letra com tempos (LRC) não espera: o alinhamento por palavra dela continua opcional. Sem o
    alinhador instalado, a letra sem tempos vale como antes. A falha fica só na memória do
    backend: reiniciar tenta de novo, e colar outra letra começa outro job.

## 2026-12-24 — Faixa do cache sem o arquivo tocável sai da busca

35. **`is_ready` confere o arquivo que o player toca para o tipo da faixa.** A busca vazia
    (`GET /api/search?q=`) dava 500 porque ordenava as faixas pela data do `instrumental.wav`,
    e vídeo de karaokê (`kind: "video"`) não tem esse arquivo, só `video.mp4` (era o caso de
    `Q4W-se7b3To`; nada tinha sumido). Agora a data vem de `TrackCache.media_path` (o
    `video.mp4` no tipo `video`, o `instrumental.wav` nos outros), e `is_ready` exige esse
    arquivo, e não mais "qualquer um dos dois". Uma faixa `separate` que perdeu o
    `instrumental.wav` (ou `video` sem o `video.mp4`) deixa de estar pronta: fica de fora da
    lista do cache, vem como `cached: false` nos resultados do YouTube e, ao ser pedida de novo,
    `clear_partial` limpa os restos (mantendo letra e tipo escolhido) e ela é preparada de
    novo. Escolhemos tirar da lista em vez de devolvê-la como "não pronta" porque a lista do
    cache só tem faixas prontas e o contrato REST não muda. `track.json` ilegível mantém a
    regra antiga, para `load` levantar o erro e a busca registrar o aviso. `GET .../audio` de
    um vídeo de karaokê responde 404 em vez de 500.

## 2026-12-24 — Vídeos de fundo no player

36. **Fundo do player em vídeo, mudo e aleatório.** No lugar da capa parada, o player toca
    vídeos de uma playlist do YouTube sem copyright, sem som: um vídeo por música, em loop,
    sorteado a cada música em ordem aleatória (cada rodada embaralha todos menos o último,
    então nada repete em seguida; cada vídeo começa num ponto sorteado). O loop é para a
    música pausada, ou mais longa que o vídeo, não deixar o fundo acabar ou trocar no meio.
    - **Configuração:** `KARAOKE_BACKGROUND_PLAYLIST_URL` (padrão: a playlist
      `PL4bkoEjjgOo1bXr29WolooAa_DTr3wW1a`, 23 vídeos) e `KARAOKE_BACKGROUND_EXCLUDE` (lista
      JSON de ids; padrão `["0RJQI3kznHs"]`, o 22º, "Estrelas", 3:33, curto demais). Exclui
      por id e não pela posição porque a posição muda se o dono da playlist mexer nela.
      Playlist vazia desliga os fundos. Pasta: `data/backgrounds/` (`KARAOKE_BACKGROUNDS_DIR`).
    - **Quando baixa:** ao subir o backend, numa thread de fundo, um vídeo por vez, só vídeo
      (sem áudio), H.264 em MP4 até 720p. Baixa uma vez: o que já está no disco não baixa de
      novo. Cada vídeo baixa num `.tmp.mp4` e só é renomeado quando termina, então nunca se
      serve arquivo pela metade; um vídeo que falha não para os outros, ganha uma segunda
      tentativa no fim da rodada (o YouTube às vezes devolve 403 passageiro) e, se ainda
      falhar, tenta de novo no próximo início. A lista da playlist fica em `playlist.json`: sem rede, vale a última.
    - **API:** `GET /api/backgrounds` devolve os já baixados (`videos`, `total`, `status`,
      `error`) e `GET /api/backgrounds/{id}/video` serve o MP4 (com Range). O player pergunta
      de novo a cada 60 s enquanto ainda baixa, e os novos entram na rodada seguinte.
    - **Enquanto nada baixou** (ou com a playlist desligada, ou se todos os arquivos derem
      erro), fica a capa da música, como antes. A capa continua por baixo do vídeo e aparece
      enquanto ele carrega.
    - **Legibilidade e relógio:** o vídeo fica sob o mesmo véu `bg-black/70` que escurecia a
      capa. É um `<video muted>` separado, sem controles; a letra continua guiada só pelo
      `<audio>` da música. O componente fica montado entre uma música e outra e só troca o
      vídeo quando muda a música.
    - **Nota e ranking:** o fundo vale também nelas. As duas telas passaram de preto sólido
      para `bg-black/80` e, enquanto aparecem, a letra some (`invisible`), então por trás só
      fica o vídeo de fundo. A tela final do vídeo de karaokê continua preta.
    - **Vídeo de karaokê** (`kind: 'video'`) mostra o próprio vídeo, sem fundo.
