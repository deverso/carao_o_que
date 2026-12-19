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

  function remove(videoId: string) {
    if (videoId === selectedId) setSelectedId(null)
    queue.remove(videoId)
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-6 p-6">
      <h1 className="text-3xl font-bold text-pink-400">Cara O Quê?</h1>
      <HealthPanel />
      <AddTrackForm onAdd={queue.add} />
      {selected && <Preview item={selected} />}
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Fila ({queue.items.length})</h2>
        <QueueList
          items={queue.items}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onRemove={remove}
          onMove={queue.move}
          onRetry={(id) => void queue.retry(id).catch(console.error)}
        />
      </section>
      <ConnectPhone />
    </main>
  )
}
