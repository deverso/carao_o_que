import { useEffect, useRef, useState } from 'react'
import { usePlayerGain } from '../audio/usePlayerGain'
import { useLevels } from '../audio/useLevels'
import { useActivity } from '../hooks/useActivity'
import { useTopReveal } from '../hooks/useTopReveal'
import { useKeepAwake } from '../hooks/useKeepAwake'
import { usePlaybackReporter } from '../lyrics/usePlaybackReporter'
import { useMic } from '../mic/useMic'
import { useTuneReference } from '../mic/useTuneReference'
import type { QueueItem } from '../queue/queue'
import { postScore } from '../api/client'
import type { ScoreResult } from '../api/types'
import { useBackgrounds } from '../background/useBackgrounds'
import { pickPhrase } from '../scoring/phrases'
import { useScoring } from '../scoring/useScoring'
import { BackgroundVideo } from './BackgroundVideo'
import { CornerQr } from './ConnectPhone'
import { DebugSkip } from './DebugSkip' // DEBUG
import { EndScreen } from './EndScreen'
import { FeedbackBadge, ScoreFlow } from './ScoreScreens'
import { LyricsView } from './LyricsView'
import { MicControls } from './MicControls'
import { NextUpCorner } from './NextUp'

/** Vídeo que já é karaokê: toca como está (o celular só sabe o que está tocando). */
function KaraokeVideo({
  videoId,
  src,
  fullscreen,
  controls,
  gainDb,
  onEnded,
  onPlay,
}: {
  videoId: string
  src: string
  fullscreen: boolean
  controls: boolean
  gainDb: number
  onEnded: () => void
  onPlay: () => void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  usePlaybackReporter(videoRef, videoId, 0)
  usePlayerGain(videoRef, gainDb, videoId)
  return (
    <video
      ref={videoRef}
      key={videoId}
      controls={controls}
      autoPlay
      src={src}
      onEnded={onEnded}
      onPlay={onPlay}
      className={`w-full bg-black object-contain ${fullscreen ? 'h-full' : 'max-h-[60vh]'}`}
    />
  )
}

/** Player do karaokê: instrumental, vídeo de fundo (ou capa) e letra sincronizada, com tela cheia. */
export function Preview({
  item,
  lyricsRevision = 0,
  onFinished,
  nextItem = null,
  onAnnounceNext,
  onCancelAnnounce,
}: {
  item: QueueItem
  lyricsRevision?: number
  /** A música e as telas finais acabaram: chama a próxima da fila. */
  onFinished?: () => void
  /** A próxima da fila (aparece no canto das telas de nota e ranking). */
  nextItem?: QueueItem | null
  /** Hora de anunciar a próxima música (ranking, tela final ou fila andando sem tela). */
  onAnnounceNext?: () => void
  /** "Ficar nesta música": a próxima pessoa não vai mais ser chamada agora. */
  onCancelAnnounce?: () => void
}) {
  const sectionRef = useRef<HTMLElement>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  const [fullscreen, setFullscreen] = useState(false)
  // Em tela cheia, a barra só aparece com o mouse no topo; o cursor some parado.
  const showControls = useTopReveal(fullscreen, sectionRef)
  const active = useActivity(fullscreen)
  // Com o player aberto, o PC não entra em descanso de tela.
  useKeepAwake(true)
  // Tela final do vídeo de karaokê (só vale para a música em que apareceu).
  const [ending, setEnding] = useState<{ videoId: string; message: string } | null>(null)
  // Nota e ranking do fim de uma música separada (só com o microfone ligado).
  const [scored, setScored] = useState<{ videoId: string; result: ScoreResult } | null>(null)
  const debugScoreRef = useRef<number | null>(null) // DEBUG: nota aleatória do teste
  // Vídeos de fundo mudos, em ordem aleatória; sem nenhum baixado, fica a capa.
  const backgrounds = useBackgrounds()
  const levels = useLevels(item.videoId)
  const { loudness, trims } = levels
  const mic = useMic({ targetDb: loudness?.voice_target_lufs ?? null, trimDb: trims.micDb })
  // Volume do player: nível automático da música + ajuste fino dela.
  const playerGainDb =
    (mic.settings.autoLevel && loudness ? loudness.gain_db : 0) + trims.instrumentalDb

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === sectionRef.current)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void sectionRef.current?.requestFullscreen()
  }

  const track = item.track
  const videoUrl = track?.video_url ?? null
  usePlayerGain(audioRef, playerGainDb, `${item.videoId}-${videoUrl ? 'video' : 'audio'}`)
  const scoring = useScoring({
    videoId: item.videoId,
    mediaRef: audioRef,
    enabled: !!track?.audio_url && !videoUrl,
    micLive: mic.live,
    readNote: mic.readNote,
  })
  // A afinação suave puxa para a nota da voz original (a pontuação ouve a voz sem afinar).
  useTuneReference({
    mediaRef: audioRef,
    active: mic.live && mic.settings.tune && !mic.settings.native,
    referenceAt: scoring.referenceAt,
    setReference: mic.setTuneReference,
  })

  function finishSong() {
    const debugScore = debugScoreRef.current // DEBUG
    debugScoreRef.current = null // DEBUG
    const summary = debugScore !== null ? { score: debugScore } : scoring.summary() // DEBUG
    // Sem nota (microfone desligado): vai direto para a próxima.
    if (summary?.score == null) {
      advanceWithoutScreen()
      return
    }
    const videoId = item.videoId
    postScore(videoId, summary.score, item.participantId)
      .then((result) => setScored({ videoId, result }))
      .catch(advanceWithoutScreen) // backend fora: sem ranking, segue a fila
  }

  // Sem tela de nota/ranking, o anúncio sai na hora em que a fila anda.
  function advanceWithoutScreen() {
    onAnnounceNext?.()
    onFinished?.()
  }

  function stay(close: () => void) {
    close()
    onCancelAnnounce?.()
  }

  function next() {
    setScored(null)
    setEnding(null)
    onFinished?.()
  }

  if (!track || (!track.audio_url && !videoUrl)) return null
  return (
    <section
      ref={sectionRef}
      aria-label="Player"
      className={`relative overflow-hidden border-neutral-800 bg-black ${
        fullscreen ? 'h-screen w-screen' : 'rounded-lg border'
      } ${showControls || active ? '' : 'cursor-none'}`}
    >
      {/* Em tela cheia, o QR Code fica sempre no canto para quem quiser escolher música. */}
      {fullscreen && <CornerQr className="absolute top-[2vh] right-[2vh] z-20" />}
      {scoring.feedback && (
        <FeedbackBadge key={scoring.feedback.id} label={scoring.feedback.label} />
      )}
      {scored?.videoId === item.videoId && (
        <ScoreFlow
          result={scored.result}
          onNext={next}
          onClose={() => stay(() => setScored(null))}
          onRanking={onAnnounceNext}
        />
      )}
      {ending?.videoId === item.videoId && (
        <EndScreen
          participantId={item.participantId}
          message={ending.message}
          onNext={next}
          onClose={() => stay(() => setEnding(null))}
        />
      )}
      {/* Nas telas de nota/ranking, o canto do QR Code mostra quem vem depois. */}
      {nextItem && (scored?.videoId === item.videoId || ending?.videoId === item.videoId) && (
        <NextUpCorner item={nextItem} className="absolute top-[2vh] right-[2vh] z-50" />
      )}
      {track.cover_url && !videoUrl && (
        <img src={track.cover_url} alt="" className="absolute inset-0 h-full w-full object-cover" />
      )}
      {/* Um vídeo por música, em loop; a música seguinte sorteia outro. */}
      {!videoUrl && (
        <BackgroundVideo
          urls={backgrounds}
          songId={item.videoId}
          className="absolute inset-0 h-full w-full"
        />
      )}
      {/* O véu escuro deixa a letra legível sobre a capa ou o vídeo de fundo. Nas telas de
          nota e ranking (que têm o próprio véu), a letra some e o fundo aparece por trás. */}
      <div
        className={`relative flex flex-col gap-3 bg-black/70 ${fullscreen ? 'h-full px-6' : 'p-4'} ${
          scored?.videoId === item.videoId ? 'invisible' : ''
        }`}
      >
        <div
          data-testid="player-bar"
          aria-hidden={!showControls || undefined}
          data-reveal
          className={`flex flex-col gap-2 transition-opacity duration-300 ${
            fullscreen
              ? 'absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-black/90 to-black/50 px-6 pt-4 pb-2'
              : ''
          } ${showControls ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        >
          <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1 truncate font-semibold">
              {track.metadata?.title ?? item.videoId}
            </p>
            {/* DEBUG */}
            <DebugSkip
              container={() => sectionRef.current}
              onArm={(score) => (debugScoreRef.current = score)}
            />
            <button
              type="button"
              onClick={toggleFullscreen}
              className="shrink-0 rounded px-2 py-1 text-sm text-pink-300 hover:bg-neutral-800"
            >
              {fullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
            </button>
          </div>
          {!videoUrl && (
            <audio
              ref={audioRef}
              key={item.videoId}
              controls
              autoPlay
              src={track.audio_url ?? undefined}
              onEnded={finishSong}
              onPlay={() => setScored(null)}
              className="w-full"
            />
          )}
          <MicControls mic={mic} levels={levels} />
        </div>
        {videoUrl ? (
          <div className={fullscreen ? 'absolute inset-0' : ''}>
            <KaraokeVideo
              videoId={item.videoId}
              src={videoUrl}
              fullscreen={fullscreen}
              controls={showControls}
              gainDb={playerGainDb}
              onEnded={() => {
                setEnding((prev) => ({
                  videoId: item.videoId,
                  message: pickPhrase(prev?.message ?? null),
                }))
                onAnnounceNext?.() // vídeo de karaokê: sem ranking, anuncia na tela final
              }}
              onPlay={() => setEnding(null)}
            />
          </div>
        ) : (
          <div className={fullscreen ? 'min-h-0 flex-1' : ''}>
            <LyricsView
              key={`${item.videoId}-${lyricsRevision}`}
              videoId={item.videoId}
              audioRef={audioRef}
              fullscreen={fullscreen}
              toolbarVisible={showControls}
            />
          </div>
        )}
      </div>
    </section>
  )
}
