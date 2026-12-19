import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Participant } from '../api/types'
import { json, stubFetch } from '../test/api'
import { useParticipant } from './context'
import { ParticipantGate } from './ParticipantGate'
import { loadStoredParticipant, saveStoredParticipant } from './storage'

const ANA: Participant = {
  id: 'abcdefabcdef',
  name: 'Ana',
  created_at: 1,
  updated_at: 1,
  photo_url: '/api/participants/abcdefabcdef/photo?v=1',
}

function Inside() {
  const participant = useParticipant()
  return <p>dentro: {participant?.id}</p>
}

const resize = vi.fn(async () => 'data:image/jpeg;base64,AAAA')

function renderGate() {
  return render(
    <ParticipantGate resizeImage={resize}>
      <Inside />
    </ParticipantGate>,
  )
}

function choosePhoto() {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
  expect(input).toHaveAttribute('capture', 'user')
  expect(input).toHaveAttribute('accept', 'image/*')
  const file = new File(['x'], 'selfie.jpg', { type: 'image/jpeg' })
  fireEvent.change(input, { target: { files: [file] } })
}

beforeEach(() => localStorage.clear())
afterEach(() => {
  vi.unstubAllGlobals()
  resize.mockClear()
})

describe('ParticipantGate', () => {
  it('pede nome e selfie na primeira vez e lembra no aparelho', async () => {
    const fetchMock = stubFetch((url, init) =>
      url === '/api/participants' && init?.method === 'POST'
        ? json(ANA, 201)
        : json({ detail: '?' }, 404),
    )
    renderGate()

    expect(screen.getByRole('heading', { name: 'Quem vai cantar?' })).toBeInTheDocument()
    expect(screen.queryByText(/dentro/)).toBeNull()
    const entrar = screen.getByRole('button', { name: 'Entrar' })
    expect(entrar).toBeDisabled()

    fireEvent.change(screen.getByLabelText('Seu nome'), { target: { value: '  Ana ' } })
    expect(entrar).toBeDisabled() // falta a foto
    expect(screen.getByText('Falta a foto.')).toBeInTheDocument()

    choosePhoto()
    expect(await screen.findByRole('img', { name: 'Foto de Ana' })).toHaveAttribute(
      'src',
      'data:image/jpeg;base64,AAAA',
    )
    expect(resize).toHaveBeenCalledTimes(1)

    fireEvent.click(entrar)
    expect(await screen.findByText(`dentro: ${ANA.id}`)).toBeInTheDocument()
    expect(screen.getByText('Ana')).toBeInTheDocument()

    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!
    expect(JSON.parse(String(post[1]!.body))).toEqual({
      name: 'Ana',
      photo: 'data:image/jpeg;base64,AAAA',
    })
    expect(loadStoredParticipant()).toEqual({ id: ANA.id, name: 'Ana' })
  })

  it('não pede de novo quando o aparelho já tem perfil', async () => {
    saveStoredParticipant(ANA)
    stubFetch((url) => (url === `/api/participants/${ANA.id}` ? json(ANA) : json({}, 404)))
    renderGate()
    expect(await screen.findByText(`dentro: ${ANA.id}`)).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Foto de Ana' })).toHaveAttribute('src', ANA.photo_url)
  })

  it('pede de novo se o perfil sumiu do backend', async () => {
    saveStoredParticipant(ANA)
    stubFetch(() => json({ detail: 'participante não encontrado' }, 404))
    renderGate()
    expect(await screen.findByRole('heading', { name: 'Quem vai cantar?' })).toBeInTheDocument()
    expect(loadStoredParticipant()).toBeNull()
  })

  it('segue com o perfil guardado se o backend estiver fora do ar', async () => {
    saveStoredParticipant(ANA)
    stubFetch(() => {
      throw new TypeError('Failed to fetch')
    })
    renderGate()
    expect(await screen.findByText(`dentro: ${ANA.id}`)).toBeInTheDocument()
  })

  it('troca o nome sem exigir foto nova', async () => {
    saveStoredParticipant(ANA)
    const fetchMock = stubFetch((_url, init) => {
      if (init?.method === 'PUT') return json({ ...ANA, name: 'Ana Maria' })
      return json(ANA)
    })
    renderGate()
    fireEvent.click(await screen.findByRole('button', { name: 'Trocar nome/foto' }))
    fireEvent.change(screen.getByLabelText('Seu nome'), { target: { value: 'Ana Maria' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }))

    expect(await screen.findByText('Ana Maria')).toBeInTheDocument()
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!
    expect(put[0]).toBe(`/api/participants/${ANA.id}`)
    expect(JSON.parse(String(put[1]!.body))).toEqual({ name: 'Ana Maria' })
    expect(loadStoredParticipant()).toEqual({ id: ANA.id, name: 'Ana Maria' })
  })

  it('mostra o erro do servidor', async () => {
    stubFetch(() => json({ detail: 'foto grande demais (máx. 2 MB)' }, 422))
    renderGate()
    fireEvent.change(screen.getByLabelText('Seu nome'), { target: { value: 'Ana' } })
    choosePhoto()
    await screen.findByRole('img', { name: 'Foto de Ana' })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Entrar' }))
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('foto grande demais')
    expect(screen.queryByText(/dentro/)).toBeNull()
  })
})
