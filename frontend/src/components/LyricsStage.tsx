import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { LyricLine } from '../api/types'
import {
  COUNTDOWN_LINE,
  COUNTDOWN_MS,
  lineEnd,
  stageAt,
  type StageSlot,
  type StageState,
} from '../lyrics/stage'
import { lyricTime } from '../lyrics/sync'
import { paintFill, timedWords } from '../lyrics/wipe'

/** Tamanho fixo das linhas: 80% da linha atual do layout anterior (7vh em tela cheia, text-3xl). */
const SIZE = { normal: 'text-2xl', fullscreen: 'text-[5.6vh]' }

/** Mesmas linhas e mesma palavra não re-renderizam: o preenchimento é pintado direto no DOM. */
function stageKey(s: StageState): string {
  return `${s.slots.map((x) => `${x.line}${x.state[0]}`).join()}|${s.word}`
}

/** Relógio do <audio>: recalcula a cada frame enquanto toca, e em seek/play quando pausado. */
function useStage(
  audioRef: RefObject<HTMLAudioElement | null>,
  rootRef: RefObject<HTMLElement | null>,
  lines: LyricLine[],
  offsetMs: number,
): StageState {
  const [stage, setStage] = useState(() => stageAt(lines, lyricTime(0, offsetMs)))
  const lastT = useRef(lyricTime(0, offsetMs))
  // Linha nova entrou na tela: já pinta com o tempo atual (importa com o áudio pausado).
  useLayoutEffect(() => paintFill(rootRef.current, lastT.current), [stage, rootRef])
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    let frame = 0
    let key = ''
    const tick = () => {
      const t = lyricTime(audio.currentTime, offsetMs)
      lastT.current = t
      paintFill(rootRef.current, t)
      const next = stageAt(lines, t)
      const nextKey = stageKey(next)
      if (nextKey !== key) {
        key = nextKey
        setStage(next)
      }
      if (!audio.paused) frame = requestAnimationFrame(tick)
    }
    const start = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(tick)
    }
    const events = ['play', 'seeked', 'loadedmetadata'] as const
    events.forEach((name) => audio.addEventListener(name, start))
    start()
    return () => {
      cancelAnimationFrame(frame)
      events.forEach((name) => audio.removeEventListener(name, start))
    }
  }, [audioRef, rootRef, lines, offsetMs])
  return stage
}

/** Linha que não cabe na largura encolhe (em vez de quebrar), para as posições não mudarem. */
function FitText({ children }: { children: React.ReactNode }) {
  const outer = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLSpanElement>(null)
  const [scale, setScale] = useState(1)
  useLayoutEffect(() => {
    const box = outer.current
    const text = inner.current
    if (!box || !text) return
    const fit = () => {
      const width = text.scrollWidth
      setScale(width > box.clientWidth && width > 0 ? box.clientWidth / width : 1)
    }
    fit()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit)
    observer?.observe(box)
    observer?.observe(text) // a fonte pode carregar depois e mudar a largura
    return () => observer?.disconnect()
  }, [children])
  return (
    <div ref={outer} className="mx-auto w-[92%]">
      <span
        ref={inner}
        className="relative inline-block whitespace-nowrap"
        // Maior que a caixa, o texto começa na borda esquerda: encolhe a partir dela.
        style={
          scale < 1 ? { transform: `scale(${scale})`, transformOrigin: 'left center' } : undefined
        }
      >
        {children}
      </span>
    </div>
  )
}

interface SlotProps {
  slot: StageSlot
  lines: LyricLine[]
  word: number
  onLineClick?: (line: LyricLine) => void
}

/** Linha com cada palavra preenchida continuamente no tempo dela (ver .k-word no CSS). */
function KaraokeText({
  lines,
  index,
  state,
  word,
}: {
  lines: LyricLine[]
  index: number
  state: StageSlot['state']
  word: number
}) {
  const line = lines[index]!
  const words = timedWords(line, lineEnd(lines, index))
  if (words.length === 0) return <>♪</>
  return (
    <>
      {state === 'next' && (
        <span className="k-mark" aria-hidden="true">
          ▶
        </span>
      )}
      {words.map((w, i) => (
        <span key={i}>
          <span
            className="k-word"
            data-text={w.text}
            data-start={w.start}
            data-end={w.end}
            data-sung={state === 'sung' || (state === 'active' && i <= word) ? 'true' : undefined}
          >
            {w.text}
          </span>
          {i < words.length - 1 ? ' ' : ''}
        </span>
      ))}
    </>
  )
}

/**
 * Uma posição fixa. A linha entra subindo e aparecendo (.k-in) e sai subindo, desfocando e
 * sumindo; enquanto some, continua mostrando o último conteúdo.
 */
function SlotRow({ slot, lines, word, onLineClick }: SlotProps) {
  const [last, setLast] = useState<StageSlot | null>(slot.line === null ? null : slot)
  if (slot.line !== null && (last?.line !== slot.line || last.state !== slot.state)) setLast(slot)
  const visible = slot.line !== null
  const shown = visible ? slot : last
  const line = shown && shown.line !== null && shown.line >= 0 ? lines[shown.line]! : null
  const isBar = shown?.line === COUNTDOWN_LINE
  const state = shown?.state ?? 'next'
  const first = lines[0]?.time_ms ?? 0
  return (
    <li
      aria-hidden={!visible || undefined}
      aria-current={visible && state === 'active' && line ? 'true' : undefined}
      onClick={visible && line && onLineClick ? () => onLineClick(line) : undefined}
      className={[
        'k-line relative w-full',
        visible
          ? 'transition-none'
          : 'pointer-events-none -translate-y-[0.15em] opacity-0 transition-[opacity,transform] duration-[400ms] ease-in',
        visible && line && onLineClick ? 'cursor-pointer' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {/* A chave muda a cada linha nova: remonta e toca a animação de entrada. */}
      <div key={shown?.line ?? 'vazio'} className={shown ? 'k-in' : ''}>
        {isBar ? (
          // A barra ocupa a altura de uma linha, como se fosse parte da letra.
          <div className="flex h-[1.25em] items-center justify-center">
            <div
              role="progressbar"
              aria-label="Contagem para começar"
              className="relative h-[0.18em] w-3/5 overflow-hidden rounded-full bg-neutral-700/80"
            >
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-[#e6ff1f]"
                data-start={first - Math.min(COUNTDOWN_MS, first)}
                data-end={first}
                style={{ width: 'calc(var(--fill, 0) * 100%)' }}
              />
            </div>
          </div>
        ) : (
          <FitText>
            {line && shown?.line != null ? (
              <KaraokeText lines={lines} index={shown.line} state={state} word={word} />
            ) : (
              '\u00a0'
            )}
          </FitText>
        )}
      </div>
    </li>
  )
}

interface Props {
  audioRef: RefObject<HTMLAudioElement | null>
  lines: LyricLine[]
  offsetMs: number
  fullscreen?: boolean
  onLineClick?: (line: LyricLine) => void
}

/**
 * Letra do PC em 4 posições fixas, centralizadas. Cada linha aparece quando a de duas antes
 * termina e some quando a seguinte termina (ver `stageAt`). Antes da primeira linha, uma barra
 * de 5 s na posição dela conta o tempo até a voz entrar.
 */
export function LyricsStage({ audioRef, lines, offsetMs, fullscreen = false, onLineClick }: Props) {
  const rootRef = useRef<HTMLOListElement>(null)
  const stage = useStage(audioRef, rootRef, lines, offsetMs)
  const size = fullscreen ? SIZE.fullscreen : SIZE.normal

  return (
    <ol
      ref={rootRef}
      aria-label="Letra"
      className={`flex flex-col items-center gap-[0.35em] text-center leading-tight ${size}`}
    >
      {stage.slots.map((slot, position) => (
        <SlotRow
          key={position}
          slot={slot}
          lines={lines}
          word={stage.word}
          onLineClick={onLineClick}
        />
      ))}
    </ol>
  )
}
