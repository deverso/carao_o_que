import { useState } from 'react'
import { saveLyrics, type LyricsFormat } from '../api/client'
import type { Lyrics } from '../api/types'

interface Props {
  videoId: string
  initial: string
  onSaved: (lyrics: Lyrics) => void
  onCancel?: () => void
}

export function LyricsEditor({ videoId, initial, onSaved, onCancel }: Props) {
  const [content, setContent] = useState(initial)
  const [format, setFormat] = useState<LyricsFormat>('auto')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    setBusy(true)
    setError(null)
    try {
      onSaved(await saveLyrics(videoId, content, format))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="lyrics-editor" className="text-sm text-neutral-300">
        Cole a letra em .lrc (com tempos, ex.: <code>[00:12.50] linha</code>) ou texto simples
      </label>
      <textarea
        id="lyrics-editor"
        value={content}
        onChange={(e) => setContent(e.target.value)}
        rows={10}
        className="w-full rounded-md border border-neutral-700 bg-neutral-950/80 p-2 font-mono text-sm outline-none focus:border-pink-400"
      />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select
          aria-label="Formato da letra"
          value={format}
          onChange={(e) => setFormat(e.target.value as LyricsFormat)}
          className="rounded-md border border-neutral-700 bg-neutral-900 px-2 py-1"
        >
          <option value="auto">Detectar formato</option>
          <option value="lrc">LRC (sincronizada)</option>
          <option value="text">Texto simples</option>
        </select>
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy || !content.trim()}
          className="rounded-md bg-pink-500 px-3 py-1 font-semibold text-white hover:bg-pink-400 disabled:opacity-50"
        >
          {busy ? 'Salvando…' : 'Salvar letra'}
        </button>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md px-3 py-1 hover:bg-neutral-800"
          >
            Cancelar
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
    </div>
  )
}
