import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { BackgroundVideo } from './BackgroundVideo'

const URLS = ['/bg/a', '/bg/b', '/bg/c']
const video = () => screen.getByTestId('background-video') as HTMLVideoElement
const src = () => video().getAttribute('src')

describe('BackgroundVideo', () => {
  it('sem vídeo baixado não mostra nada (fica a capa)', () => {
    render(<BackgroundVideo urls={[]} />)
    expect(screen.queryByTestId('background-video')).toBeNull()
  })

  it('toca mudo, sem controles, e só aparece quando começa a tocar', () => {
    render(<BackgroundVideo urls={URLS} />)
    expect(URLS).toContain(src())
    expect(video().muted).toBe(true)
    expect(video().controls).toBe(false)
    expect(video()).toHaveClass('opacity-0')
    fireEvent.playing(video())
    expect(video()).toHaveClass('opacity-100')
  })

  it('fica em loop durante a música, mesmo se o vídeo acabar', () => {
    render(<BackgroundVideo urls={URLS} songId="musica1" />)
    const first = src()
    expect(video().loop).toBe(true)
    fireEvent.ended(video())
    expect(src()).toBe(first)
  })

  it('cada música sorteia outro vídeo, passando por todos antes de repetir', () => {
    const { rerender } = render(<BackgroundVideo urls={URLS} songId="m0" />)
    const seen = [src()]
    rerender(<BackgroundVideo urls={URLS} songId="m1" />)
    seen.push(src())
    rerender(<BackgroundVideo urls={URLS} songId="m2" />)
    seen.push(src())
    expect([...seen].sort()).toEqual(URLS)
    for (let k = 3; k < 13; k++) {
      const last = src()
      rerender(<BackgroundVideo urls={URLS} songId={`m${k}`} />)
      expect(src()).not.toBe(last) // nunca repete em seguida
    }
    // A mesma música re-renderizada não troca o vídeo.
    const kept = src()
    rerender(<BackgroundVideo urls={URLS} songId="m12" />)
    expect(src()).toBe(kept)
  })

  it('arquivo com erro pula para o próximo; todos com erro, desiste', () => {
    render(<BackgroundVideo urls={URLS} />)
    const first = src()
    fireEvent.error(video())
    expect(src()).not.toBe(first)
    fireEvent.error(video())
    const third = src()
    fireEvent.error(video())
    expect(src()).toBe(third)
    expect(video()).toHaveClass('opacity-0')
  })

  it('um só vídeo fica em loop', () => {
    render(<BackgroundVideo urls={['/bg/a']} />)
    expect(video().loop).toBe(true)
  })
})
