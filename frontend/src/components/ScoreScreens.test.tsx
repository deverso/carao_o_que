import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RankingEntry, ScoreResult } from '../api/types'
import { countUpValue } from '../scoring/countUp'
import { RankingScreen, ScoreFlow, SHOW_RANKING_MS, SHOW_SCORE_MS } from './ScoreScreens'

const row = (position: number, name: string, score: number, id = name): RankingEntry => ({
  position,
  entry_id: `e-${id}`,
  participant_id: `p-${id}`,
  name,
  photo_url: null,
  score,
  title: 'Boate Azul',
})

const RANKING = [row(1, 'Ana', 95), row(2, 'Bia', 88), row(3, 'Caio', 80), row(4, 'Dani', 70)]

function result(name: string, score: number): ScoreResult {
  return {
    entry: {
      id: `e-${name}`,
      video_id: 'v',
      title: 'Boate Azul',
      participant_id: `p-${name}`,
      score,
      created_at: 0,
    },
    position: RANKING.find((r) => r.name === name)!.position,
    ranking: RANKING,
  }
}

describe('telas de nota e ranking', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('nota por 15 s, ranking por 20 s e então a próxima música', () => {
    const onNext = vi.fn()
    render(<ScoreFlow result={result('Bia', 88)} onNext={onNext} onClose={() => {}} />)
    expect(screen.getByLabelText('88 pontos')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(SHOW_SCORE_MS - 100))
    expect(screen.getByRole('dialog', { name: 'Nota' })).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(100))
    expect(screen.getByRole('dialog', { name: 'Ranking' })).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(SHOW_RANKING_MS - 100))
    expect(onNext).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(100))
    expect(onNext).toHaveBeenCalledTimes(1)
  })

  it('avisa uma vez quando o ranking aparece (hora do anúncio)', () => {
    const onRanking = vi.fn()
    render(
      <ScoreFlow
        result={result('Bia', 88)}
        onNext={() => {}}
        onClose={() => {}}
        onRanking={onRanking}
      />,
    )
    act(() => vi.advanceTimersByTime(SHOW_SCORE_MS - 100))
    expect(onRanking).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Ver ranking' }))
    expect(onRanking).toHaveBeenCalledTimes(1)
    // O timer da nota terminaria agora; a tela já é o ranking e não avisa de novo.
    act(() => vi.advanceTimersByTime(SHOW_RANKING_MS))
    expect(onRanking).toHaveBeenCalledTimes(1)
  })

  it('"Ficar nesta música" para a contagem', () => {
    const onNext = vi.fn()
    const onClose = vi.fn()
    render(<RankingScreen result={result('Ana', 95)} onNext={onNext} onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ficar nesta música' }))
    expect(onClose).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Próxima música' }))
    expect(onNext).toHaveBeenCalled()
  })

  it('a nota sobe rápido e desacelera no fim', () => {
    expect(countUpValue(90, 0)).toBe(0)
    expect(countUpValue(90, 0.3)).toBeGreaterThan(70) // 30% do tempo já passou de 3/4
    expect(countUpValue(90, 0.9)).toBe(90)
    expect(countUpValue(90, 0.5)).toBeLessThan(90)
    expect(countUpValue(90, 1)).toBe(90)
  })

  it('pódio com o top 3, quem ficou fora aparece embaixo', () => {
    render(<RankingScreen result={result('Dani', 70)} onNext={() => {}} onClose={() => {}} />)
    expect(screen.getByLabelText('1º lugar: Ana, 95 pontos')).toBeInTheDocument()
    expect(screen.getByLabelText('3º lugar: Caio, 80 pontos')).toBeInTheDocument()
    expect(screen.getByText(/ficou em/)).toHaveTextContent('Dani ficou em 4º com 70 pontos')
  })

  it('quem está no top 3 não aparece de novo embaixo', () => {
    render(<RankingScreen result={result('Ana', 95)} onNext={() => {}} onClose={() => {}} />)
    expect(screen.queryByText(/ficou em/)).toBeNull()
  })
})
