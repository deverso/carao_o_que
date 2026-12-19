// DEBUG TEMPORÁRIO: remover a pasta src/debug e o <LyricsDebug> em Preview.tsx.
import { useEffect, useState } from 'react'
import {
  getLyricsDebug,
  chooseLrclibCandidate,
  type LyricsDebugInfo,
  type SourceInfo,
} from './lyricsDebugApi'

function fmtDuration(s: number | null): string {
  if (s == null) return '?'
  const m = Math.floor(s / 60)
  return `${m}:${String(Math.round(s % 60)).padStart(2, '0')}`
}

function describe(info: SourceInfo): string {
  return [info.artist_name, info.track_name, info.album_name].filter(Boolean).join(' · ')
}

export function LyricsDebug({ videoId, onChanged }: { videoId: string; onChanged: () => void }) {
  const [info, setInfo] = useState<LyricsDebugInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    getLyricsDebug(videoId)
      .then((data) => !cancelled && setInfo(data))
      .catch((err: unknown) => !cancelled && setError(String(err)))
    return () => {
      cancelled = true
    }
  }, [videoId, reload])

  async function choose(id: number) {
    setBusyId(id)
    try {
      await chooseLrclibCandidate(videoId, id)
      onChanged()
      setReload((r) => r + 1)
    } catch (err) {
      setError(String(err))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <details
      data-testid="lyrics-debug"
      className="rounded border border-dashed border-amber-500/60 bg-black/80 p-2 font-mono text-xs text-amber-100"
    >
      <summary className="cursor-pointer text-amber-300">
        DEBUG · letra usada:{' '}
        {info?.used
          ? `#${info.used.lrclib_id} ${describe(info.used)} (${fmtDuration(info.used.duration_s)})`
          : info
            ? info.source === 'manual'
              ? 'colada manualmente'
              : 'desconhecida (clique em "Buscar de novo" para registrar)'
            : '…'}
      </summary>
      {error && <p className="text-red-300">{error}</p>}
      {info && (
        <div className="mt-2 flex flex-col gap-2">
          <p>
            Busca: artista="{info.query_artist ?? ''}" título="{info.query_title}" · vídeo{' '}
            {fmtDuration(info.video_duration_s)}
          </p>
          {info.error && <p className="text-red-300">{info.error}</p>}
          <table className="w-full text-left">
            <thead className="text-amber-400">
              <tr>
                <th className="pr-2">id</th>
                <th className="pr-2">artista · faixa · álbum</th>
                <th className="pr-2">dur.</th>
                <th className="pr-2">sync</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {info.candidates.map((c) => {
                const used = c.lrclib_id === info.used?.lrclib_id
                return (
                  <tr key={c.lrclib_id ?? c.track_name} className={used ? 'bg-amber-900/40' : ''}>
                    <td className="pr-2 align-top">{c.lrclib_id}</td>
                    <td className="pr-2 align-top">
                      {describe(c)}
                      {c.preview && <div className="text-amber-100/60">{c.preview}</div>}
                    </td>
                    <td className="pr-2 align-top">{fmtDuration(c.duration_s)}</td>
                    <td className="pr-2 align-top">{c.synced ? 'sim' : 'não'}</td>
                    <td className="align-top">
                      {used ? (
                        'em uso'
                      ) : (
                        <button
                          type="button"
                          disabled={busyId !== null || c.lrclib_id === null}
                          onClick={() => c.lrclib_id !== null && void choose(c.lrclib_id)}
                          className="rounded border border-amber-500/60 px-1 hover:bg-amber-900/60 disabled:opacity-40"
                        >
                          {busyId === c.lrclib_id ? '…' : 'usar'}
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {info.candidates.length === 0 && <p>Nenhum candidato na busca.</p>}
        </div>
      )}
    </details>
  )
}
