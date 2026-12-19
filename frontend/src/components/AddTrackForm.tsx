import { useState, type FormEvent } from 'react'

export function AddTrackForm({ onAdd }: { onAdd: (url: string) => Promise<void> }) {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const value = url.trim()
    if (!value) return
    setBusy(true)
    setError(null)
    try {
      await onAdd(value)
      setUrl('')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <label htmlFor="track-url" className="text-sm text-neutral-400">
        Adicionar música (URL do YouTube)
      </label>
      <div className="flex gap-2">
        <input
          id="track-url"
          type="text"
          inputMode="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://www.youtube.com/watch?v=…"
          className="min-w-0 flex-1 rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 outline-none focus:border-pink-400"
        />
        <button
          type="submit"
          disabled={busy || !url.trim()}
          className="rounded-md bg-pink-500 px-4 py-2 font-semibold text-white hover:bg-pink-400 disabled:opacity-50"
        >
          {busy ? 'Enviando…' : 'Adicionar'}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
    </form>
  )
}
