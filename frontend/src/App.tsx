import { useState } from 'react'
import { AddTrackForm } from './components/AddTrackForm'
import ConnectPhone from './components/ConnectPhone'
import { HealthPanel } from './components/HealthPanel'
import { Preview } from './components/Preview'
import { QueueList } from './components/QueueList'
import { useQueue } from './queue/useQueue'

export default function App() {
  const queue = useQueue()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selected = queue.items.find((item) => item.videoId === selectedId) ?? null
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
    const index = queue.items.findIndex((item) => item.videoId === selectedId)
    const next = index >= 0 ? (queue.items[index + 1] ?? null) : null
    setSelectedId(next?.videoId ?? null)
    queue.remove(selectedId)
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-6 p-6">
      <h1 className="text-3xl font-bold text-pink-400">Cara O Quê?</h1>
      <HealthPanel />
      <AddTrackForm onAdd={add} />
      {selected && <Preview item={selected} lyricsRevision={lyricsRevision} onFinished={advance} />}
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Fila ({queue.items.length})</h2>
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
