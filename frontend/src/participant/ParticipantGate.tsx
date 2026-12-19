import { useEffect, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react'
import { ApiError, createParticipant, getParticipant, updateParticipant } from '../api/client'
import type { Participant } from '../api/types'
import { ParticipantContext } from './context'
import { resizeImage as defaultResize } from './resizeImage'
import { clearStoredParticipant, loadStoredParticipant, saveStoredParticipant } from './storage'

interface Props {
  children: ReactNode
  /** Reduz a foto escolhida; os testes trocam por um dublê (jsdom não tem canvas). */
  resizeImage?: (file: Blob) => Promise<string>
}

type State =
  | { kind: 'checking' }
  | { kind: 'form'; editing: Participant | null }
  | { kind: 'ready'; participant: Participant }

function initialState(): State {
  return loadStoredParticipant() ? { kind: 'checking' } : { kind: 'form', editing: null }
}

function Avatar({ src, name, size }: { src: string | null; name: string; size: string }) {
  const initial = name.trim().charAt(0).toUpperCase() || '?'
  return src ? (
    <img
      src={src}
      alt={`Foto de ${name || 'participante'}`}
      className={`${size} rounded-full object-cover`}
    />
  ) : (
    <span
      aria-hidden="true"
      className={`${size} flex items-center justify-center rounded-full bg-neutral-800 text-neutral-400`}
    >
      {initial}
    </span>
  )
}

/**
 * Antes da tela do celular: pede nome e selfie uma vez e lembra no aparelho.
 * Por http na rede local o iPhone não libera a câmera para a página (getUserMedia), então a
 * foto vem do `<input type="file" capture="user">`, que abre a câmera frontal do sistema.
 */
export function ParticipantGate({ children, resizeImage = defaultResize }: Props) {
  const [state, setState] = useState<State>(initialState)

  // Confere se o perfil guardado ainda existe no backend (pode ter sido apagado).
  useEffect(() => {
    const stored = loadStoredParticipant()
    if (!stored) return
    const controller = new AbortController()
    getParticipant(stored.id, controller.signal)
      .then((participant) => setState({ kind: 'ready', participant }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        if (error instanceof ApiError && error.status === 404) {
          clearStoredParticipant()
          setState({ kind: 'form', editing: null })
          return
        }
        // Backend fora do ar: segue com o que está guardado; a fila mostra o erro.
        setState({
          kind: 'ready',
          participant: { ...stored, created_at: 0, updated_at: 0, photo_url: null },
        })
      })
    return () => controller.abort()
  }, [])

  if (state.kind === 'checking') {
    return <p className="p-6 text-center text-sm text-neutral-400">Carregando…</p>
  }

  if (state.kind === 'form') {
    return (
      <ProfileForm
        editing={state.editing}
        resizeImage={resizeImage}
        onDone={(participant) => {
          saveStoredParticipant(participant)
          setState({ kind: 'ready', participant })
        }}
        onCancel={
          state.editing ? () => setState({ kind: 'ready', participant: state.editing! }) : undefined
        }
      />
    )
  }

  const { participant } = state
  return (
    <ParticipantContext.Provider value={participant}>
      <div className="mx-auto flex max-w-md items-center gap-3 px-4 pt-3">
        <Avatar src={participant.photo_url} name={participant.name} size="h-9 w-9" />
        <p className="min-w-0 flex-1 truncate text-sm">
          Olá, <strong>{participant.name}</strong>
        </p>
        <button
          type="button"
          onClick={() => setState({ kind: 'form', editing: participant })}
          className="rounded-full border border-neutral-700 px-3 py-1 text-xs text-neutral-300"
        >
          Trocar nome/foto
        </button>
      </div>
      {children}
    </ParticipantContext.Provider>
  )
}

interface FormProps {
  editing: Participant | null
  resizeImage: (file: Blob) => Promise<string>
  onDone: (participant: Participant) => void
  onCancel?: () => void
}

function ProfileForm({ editing, resizeImage, onDone, onCancel }: FormProps) {
  const [name, setName] = useState(editing?.name ?? '')
  // Foto nova (data URL já reduzida); null = manter a atual (ao editar) ou ainda sem foto.
  const [photo, setPhoto] = useState<string | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const preview = photo ?? editing?.photo_url ?? null
  const trimmed = name.trim()
  const canSubmit = trimmed.length > 0 && preview !== null && !preparing && !saving

  async function pickPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = '' // permite tirar outra foto igual em seguida
    if (!file) return
    setPreparing(true)
    setError(null)
    try {
      setPhoto(await resizeImage(file))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setPreparing(false)
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit) return
    setSaving(true)
    setError(null)
    try {
      const participant = editing
        ? await updateParticipant(editing.id, { name: trimmed, ...(photo ? { photo } : {}) })
        : await createParticipant(trimmed, photo)
      onDone(participant)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-6 p-6">
      <header className="space-y-1 pt-4 text-center">
        <h1 className="text-2xl font-bold text-pink-400">
          {editing ? 'Seu perfil' : 'Quem vai cantar?'}
        </h1>
        <p className="text-sm text-neutral-400">
          {editing
            ? 'Troque o nome ou tire outra foto.'
            : 'Escreva seu nome e tire uma selfie para entrar.'}
        </p>
      </header>

      <form onSubmit={submit} className="flex flex-col items-center gap-5">
        <Avatar src={preview} name={trimmed} size="h-36 w-36 text-4xl" />

        <label className="cursor-pointer rounded-full bg-neutral-800 px-5 py-2 text-sm font-semibold active:bg-neutral-700">
          {preparing ? 'Preparando a foto…' : preview ? 'Tirar outra foto' : 'Tirar selfie'}
          <input
            type="file"
            accept="image/*"
            capture="user"
            onChange={(e) => void pickPhoto(e)}
            disabled={preparing || saving}
            className="sr-only"
          />
        </label>

        <div className="w-full">
          <label htmlFor="participant-name" className="mb-1 block text-sm text-neutral-400">
            Seu nome
          </label>
          <input
            id="participant-name"
            type="text"
            autoComplete="nickname"
            enterKeyHint="done"
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Como quer ser chamado"
            className="w-full rounded-full border border-neutral-700 bg-neutral-900 px-4 py-3 text-base focus:border-pink-400 focus:outline-none"
          />
        </div>

        {error && (
          <p role="alert" className="text-sm text-red-300">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          className="w-full rounded-full bg-pink-500 py-3 font-semibold text-white disabled:opacity-50"
        >
          {saving ? 'Salvando…' : editing ? 'Salvar' : 'Entrar'}
        </button>
        {!preview && trimmed && <p className="-mt-3 text-xs text-neutral-500">Falta a foto.</p>}
        {onCancel && (
          <button type="button" onClick={onCancel} className="text-sm text-neutral-400">
            Cancelar
          </button>
        )}
      </form>
    </main>
  )
}
