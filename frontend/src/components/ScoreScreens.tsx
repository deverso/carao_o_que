import { useRef, useState, type CSSProperties } from 'react'
import type { RankingEntry, ScoreResult } from '../api/types'
import type { Feedback } from '../scoring/scorer'
import { useCountUp } from '../scoring/countUp'
import { FEEDBACK_MS } from '../scoring/useScoring'
import { TimerBar } from './TimerBar'

/** Tempo na tela da nota e na do ranking; depois vem o ranking e a próxima música. */
export const SHOW_SCORE_MS = 15000
export const SHOW_RANKING_MS = 20000

/** "Perfeito!", "Bom" ou "Quase", no topo, a cada pausa entre frases. */
export function FeedbackBadge({ label }: { label: Feedback }) {
  const color =
    label === 'Perfeito!' ? 'text-[#e6ff1f]' : label === 'Bom' ? 'text-sky-300' : 'text-orange-300'
  return (
    <p
      role="status"
      style={{ '--k-feedback-ms': `${FEEDBACK_MS}ms` } as CSSProperties}
      className={`k-feedback pointer-events-none absolute inset-x-0 top-[6vh] z-[35] text-center text-[6vh] font-black tracking-wide drop-shadow-[0_3px_6px_rgba(0,0,0,0.9)] ${color}`}
    >
      {label}
    </p>
  )
}

function Avatar({
  entry,
  size,
}: {
  entry: Pick<RankingEntry, 'name' | 'photo_url'>
  size: string
}) {
  return entry.photo_url ? (
    <img
      src={entry.photo_url}
      alt={`Foto de ${entry.name}`}
      className={`${size} rounded-full border-4 border-pink-400 object-cover`}
    />
  ) : (
    <div
      aria-hidden
      className={`${size} flex items-center justify-center rounded-full border-4 border-pink-400 bg-neutral-800 text-[4vh] font-bold`}
    >
      {entry.name.slice(0, 1).toUpperCase()}
    </div>
  )
}

const ordinal = (n: number) => `${n}º`

function isSinger(row: RankingEntry, result: ScoreResult) {
  return result.entry.participant_id
    ? row.participant_id === result.entry.participant_id
    : row.entry_id === result.entry.id
}

const PODIUM = [
  // Ordem na tela: 2º, 1º, 3º.
  { index: 1, height: 'h-[16vh]', avatar: 'h-[13vh] w-[13vh]', medal: 'bg-neutral-300' },
  { index: 0, height: 'h-[24vh]', avatar: 'h-[17vh] w-[17vh]', medal: 'bg-[#e6ff1f]' },
  { index: 2, height: 'h-[11vh]', avatar: 'h-[11vh] w-[11vh]', medal: 'bg-orange-400' },
]

/** Ranking da sessão em pódio; quem cantou fora do top 3 aparece embaixo, menor. */
export function RankingScreen({
  result,
  onNext,
  onClose,
}: {
  result: ScoreResult
  onNext: () => void
  onClose: () => void
}) {
  const top = result.ranking.slice(0, 3)
  const singer = result.ranking.find((row) => isSinger(row, result))
  const outside = singer && !top.includes(singer) ? singer : null
  return (
    <div
      role="dialog"
      aria-label="Ranking"
      className="k-in absolute inset-0 z-40 flex flex-col items-center justify-center gap-[3vh] bg-black/80 p-6 text-center"
    >
      <TimerBar durationMs={SHOW_RANKING_MS} onDone={onNext} />
      <h2 className="text-[4.5vh] font-black text-pink-300">Ranking da noite</h2>
      <ol className="flex items-end justify-center gap-[2vw]">
        {PODIUM.map(({ index, height, avatar, medal }) => {
          const row = top[index]
          if (!row) return <li key={index} className="w-[18vw]" aria-hidden />
          const me = isSinger(row, result)
          return (
            <li
              key={row.entry_id}
              aria-label={`${ordinal(row.position)} lugar: ${row.name}, ${row.score} pontos`}
              className="flex w-[18vw] flex-col items-center gap-[1vh]"
            >
              <Avatar entry={row} size={avatar} />
              <p
                className={`max-w-full truncate text-[2.8vh] font-bold ${me ? 'text-[#e6ff1f]' : ''}`}
              >
                {row.name}
              </p>
              <p className="text-[2.4vh] text-neutral-300">{row.score} pontos</p>
              <div
                className={`flex w-full items-start justify-center rounded-t-lg ${height} ${
                  me ? 'bg-pink-500/80' : 'bg-neutral-800'
                }`}
              >
                <span
                  className={`mt-[1.5vh] rounded-full px-[1.2vh] text-[3vh] font-black text-black ${medal}`}
                >
                  {ordinal(row.position)}
                </span>
              </div>
            </li>
          )
        })}
      </ol>
      {outside && (
        <div className="flex items-center gap-3 rounded-full bg-neutral-900 px-4 py-2 text-neutral-300">
          <Avatar entry={outside} size="h-[6vh] w-[6vh]" />
          <p className="text-[2.4vh]">
            {outside.name} ficou em{' '}
            <strong className="text-white">{ordinal(outside.position)}</strong> com {outside.score}{' '}
            pontos
          </p>
        </div>
      )}
      <div className="flex gap-3">
        <button
          type="button"
          onClick={onNext}
          className="rounded-full bg-pink-500 px-5 py-2 text-sm font-semibold text-white hover:bg-pink-400"
        >
          Próxima música
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full bg-neutral-800 px-5 py-2 text-sm text-neutral-200 hover:bg-neutral-700"
        >
          Ficar nesta música
        </button>
      </div>
    </div>
  )
}

function ScoreNumber({ score }: { score: number }) {
  const value = useCountUp(score)
  return (
    <p
      aria-label={`${score} pontos`}
      className="text-[22vh] leading-none font-black text-[#e6ff1f] tabular-nums drop-shadow-[0_4px_8px_rgba(0,0,0,0.9)]"
    >
      {value}
    </p>
  )
}

/**
 * Fim de uma música pontuada: a nota subindo por 15 s, o ranking por 20 s e então a
 * próxima música da fila (`onNext`). Os botões adiantam; "Ficar nesta música" para tudo.
 */
export function ScoreFlow({
  result,
  onNext,
  onClose,
  onRanking,
}: {
  result: ScoreResult
  onNext: () => void
  onClose: () => void
  /** O ranking apareceu (uma vez por exibição): hora de anunciar a próxima música. */
  onRanking?: () => void
}) {
  const [stage, setStage] = useState<'score' | 'ranking'>('score')
  // Fora de efeito: o timer e o botão podem disparar juntos, e re-render não chama de novo.
  const rankingShown = useRef(false)
  function showRanking() {
    setStage('ranking')
    if (rankingShown.current) return
    rankingShown.current = true
    onRanking?.()
  }

  if (stage === 'ranking')
    return <RankingScreen result={result} onNext={onNext} onClose={onClose} />
  const singer = result.ranking.find((row) => isSinger(row, result))
  return (
    <div
      role="dialog"
      aria-label="Nota"
      className="k-in absolute inset-0 z-40 flex flex-col items-center justify-center gap-[2vh] bg-black/80 p-6 text-center"
    >
      <TimerBar durationMs={SHOW_SCORE_MS} onDone={showRanking} />
      {singer && result.entry.participant_id && (
        <div className="flex flex-col items-center gap-[1vh]">
          <Avatar entry={singer} size="h-[14vh] w-[14vh]" />
          <p className="text-[3.5vh] font-bold text-pink-300">{singer.name}</p>
        </div>
      )}
      <ScoreNumber score={result.entry.score} />
      <p className="text-[3vh] text-neutral-300">pontos</p>
      <button
        type="button"
        onClick={showRanking}
        className="rounded-full bg-neutral-800 px-5 py-2 text-sm text-neutral-200 hover:bg-neutral-700"
      >
        Ver ranking
      </button>
    </div>
  )
}
