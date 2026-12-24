import { useState } from 'react'
import { useAnnouncer } from './announce/useAnnouncer'
import { AddTrackForm } from './components/AddTrackForm'
import ConnectPhone from './components/ConnectPhone'
import { HealthPanel } from './components/HealthPanel'
import { Preview } from './components/Preview'
import { QueueList } from './components/QueueList'
import { nextPlayable } from './queue/queue'
import { useQueue } from './queue/useQueue'

export default function App() {
  const queue = useQueue()
  const announcer = useAnnouncer()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selected = queue.items.find((item) => item.videoId === selectedId) ?? null
  // Quem vem depois da música tocando (o mesmo que advance() vai chamar): pula as sem letra.
  const upNext = nextPlayable(queue.items, selectedId)
  // Lista de letras aberta (só quando a pessoa clica em "Letra" para trocar).
  const [lyricsOpenId, setLyricsOpenId] = useState<string | null>(null)
  // Muda quando a letra é trocada, para o player recarregar a letra.
  const [lyricsRevision, setLyricsRevision] = useState(0)

  async function add(url: string) {
    await queue.add(url)
  }

  function remove(videoId: string) {
    if (videoId === selectedId) setSelectedId(null)
    queue.remove(videoId)
  }

  // Fim da música (e das telas de nota/ranking): tira ela da fila e toca a próxima.
  function advance() {
    if (!selectedId) return
    // Músicas sem letra ficam na fila, mas são puladas até alguém escolher a letra.
    setSelectedId(nextPlayable(queue.items, selectedId)?.videoId ?? null)
    queue.remove(selectedId)
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-6 p-6">
      <h1 className="text-3xl font-bold text-pink-400">Cara O Quê?</h1>
      <HealthPanel />
      <AddTrackForm onAdd={add} />
      {selected && (
        <Preview
          item={selected}
          lyricsRevision={lyricsRevision}
          onFinished={advance}
          nextItem={upNext}
          // Anúncio uma vez por fim de música (ranking/tela final), só se houver próxima.
          onAnnounceNext={() => {
            if (upNext) announcer.announce(upNext)
          }}
          onCancelAnnounce={announcer.cancel}
        />
      )}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Fila ({queue.items.length})</h2>
          <label className="flex items-center gap-2 text-sm text-neutral-300">
            <input
              type="checkbox"
              checked={announcer.enabled}
              onChange={(e) => announcer.setEnabled(e.target.checked)}
              className="accent-pink-500"
            />
            Anunciar a próxima música
          </label>
        </div>
        <QueueList
          items={queue.items}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onRemove={remove}
          onMove={queue.move}
          onRetry={(id) => void queue.retry(id).catch(console.error)}
          lyricsOpenId={lyricsOpenId}
          onToggleLyrics={(id) => setLyricsOpenId((open) => (open === id ? null : id))}
          onSetKind={(id, kind) => {
            if (id === selectedId) setSelectedId(null) // o player troca de vídeo/instrumental
            queue.setKind(id, kind)
          }}
          onLyricsChosen={() => {
            setLyricsRevision((r) => r + 1)
            setLyricsOpenId(null) // escolheu: fecha a lista
          }}
        />
      </section>
      <ConnectPhone />
    </main>
  )
}
