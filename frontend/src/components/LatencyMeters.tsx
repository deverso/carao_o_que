import { useEffect, useState } from 'react'
import type { VoiceLatency, VoiceStatus } from '../api/types'
import type { LatencyReport } from '../mic/engine'
import { estimateMs, fmtMs, NOTICEABLE_MS } from '../mic/latency/report'
import type { MicControl } from '../mic/useMic'

function Row({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-neutral-800 py-1">
      <dt className="text-neutral-300">
        {label}
        {hint && <span className="block text-[11px] text-neutral-500">{hint}</span>}
      </dt>
      <dd className="shrink-0 font-mono tabular-nums">{value}</dd>
    </div>
  )
}

const NATIVE_ROWS: { key: keyof VoiceLatency; label: string; hint?: string }[] = [
  { key: 'input_ms', label: 'Entrada (mic + driver)', hint: 'Como o driver informa' },
  { key: 'block_ms', label: 'Bloco de processamento', hint: 'Amostras tratadas de cada vez' },
  {
    key: 'buffer_ms',
    label: 'Folga entre mic e fone',
    hint: 'São dois aparelhos USB com relógios próprios',
  },
  { key: 'tune_ms', label: 'Afinação suave' },
  { key: 'output_ms', label: 'Saída (driver + fone)', hint: 'Como o driver informa' },
]

/** Medidores do retorno nativo: o caminho todo fica fora do navegador. */
function NativeLatencyMeters({ mic }: { mic: MicControl }) {
  const [status, setStatus] = useState<VoiceStatus | null>(null)
  useEffect(() => {
    const read = () => setStatus(mic.native.latest())
    read()
    const timer = setInterval(read, 1000)
    return () => clearInterval(timer)
  }, [mic])

  const latency = status?.latency
  if (!mic.live || !status || !latency) {
    return <p className="text-xs text-neutral-500">Ligue o microfone para ver os medidores.</p>
  }
  return (
    <div className="flex flex-col gap-3 text-xs">
      <dl>
        {NATIVE_ROWS.map((row) => (
          <Row key={row.key} label={row.label} value={fmtMs(latency[row.key])} hint={row.hint} />
        ))}
        <Row label="Reverb e eco (em paralelo, não atrasam a voz)" value={fmtMs(0)} />
        <Row
          label="Taxa de amostragem"
          value={status.sample_rate ? `${status.sample_rate} Hz` : 'não informado'}
        />
        <Row
          label="Cortes no fone"
          value={String(status.underruns)}
          hint="Se sobe sem parar, aumente o bloco"
        />
        <Row
          label="Uso do processador no áudio"
          value={`${Math.round(status.load * 100)}%`}
          hint="Perto de 100% começa a falhar"
        />
        <Row label="Total estimado (voz no fone)" value={fmtMs(latency.total_ms)} />
      </dl>
      <p className={latency.total_ms > NOTICEABLE_MS ? 'text-amber-300' : 'text-lime-300'}>
        {latency.total_ms > NOTICEABLE_MS
          ? `Acima de ${NOTICEABLE_MS} ms dá para sentir o atraso. Tente o mic exclusivo ou um bloco menor.`
          : 'Atraso baixo: não deve atrapalhar a cantar.'}{' '}
        O teste de ida e volta só existe no modo do navegador.
      </p>
    </div>
  )
}

/** Medidores de atraso do retorno da voz, para achar o gargalo. */
export function LatencyMeters({ mic }: { mic: MicControl }) {
  if (mic.settings.native) return <NativeLatencyMeters mic={mic} />
  return <BrowserLatencyMeters mic={mic} />
}

function BrowserLatencyMeters({ mic }: { mic: MicControl }) {
  const [report, setReport] = useState<LatencyReport | null>(null)
  const [roundTrip, setRoundTrip] = useState<{ ms: number | null; failed?: string } | null>(null)
  const [measuring, setMeasuring] = useState(false)

  useEffect(() => {
    const read = () => setReport(mic.latency())
    read()
    const timer = setInterval(read, 1000)
    return () => clearInterval(timer)
  }, [mic])

  if (!mic.live || !report) {
    return <p className="text-xs text-neutral-500">Ligue o microfone para ver os medidores.</p>
  }

  async function measure() {
    setMeasuring(true)
    setRoundTrip(null)
    try {
      setRoundTrip({ ms: await mic.measureRoundTrip() })
    } catch (err) {
      setRoundTrip({ ms: null, failed: err instanceof Error ? err.message : String(err) })
    } finally {
      setMeasuring(false)
    }
  }

  const app = report.stages.reduce((sum, s) => sum + s.ms, 0)
  const estimate = estimateMs(report)
  const total = roundTrip?.ms != null ? roundTrip.ms + app : null
  const rateMismatch =
    report.inputSampleRate !== null && report.inputSampleRate !== report.sampleRate

  return (
    <div className="flex flex-col gap-3 text-xs">
      <dl>
        <Row
          label="Buffer do navegador"
          value={fmtMs(report.baseMs)}
          hint="Bloco que o Chrome processa de cada vez"
        />
        <Row
          label="Saída (driver + fone)"
          value={fmtMs(report.outputMs)}
          hint="Do navegador até o som sair no fone"
        />
        <Row
          label="Entrada (mic + driver)"
          value={fmtMs(report.inputMs)}
          hint="Do microfone até o navegador, como o Chrome informa"
        />
        {report.stages.map((stage) => (
          <Row key={stage.name} label={stage.name} value={fmtMs(stage.ms)} />
        ))}
        <Row
          label="Taxa de amostragem"
          value={`${report.sampleRate} Hz${
            report.inputSampleRate ? ` / mic ${report.inputSampleRate} Hz` : ''
          }`}
          hint={rateMismatch ? 'Diferentes: o Chrome converte, e isso atrasa um pouco' : undefined}
        />
        <Row
          label="Estimativa pelo que o navegador informa"
          value={estimate === null ? 'não informado' : fmtMs(estimate)}
        />
      </dl>

      <div className="flex flex-col gap-1 rounded bg-neutral-900 p-2">
        <p className="text-neutral-300">
          <strong>Teste de ida e volta:</strong> encoste o fone no microfone, volume médio, fique em
          silêncio e clique em Medir. Toca 5 cliques e mede quanto cada um volta pelo mic.
        </p>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void measure()}
            disabled={measuring}
            className="rounded bg-neutral-800 px-3 py-1 text-neutral-100 hover:bg-neutral-700 disabled:opacity-50"
          >
            {measuring ? 'Medindo…' : 'Medir'}
          </button>
          {roundTrip && roundTrip.ms !== null && (
            <span role="status" className="font-mono">
              Ida e volta: {fmtMs(roundTrip.ms)} · voz no fone ≈ {fmtMs(total)}
            </span>
          )}
          {roundTrip && roundTrip.ms === null && (
            <span role="status" className="text-amber-300">
              {roundTrip.failed ??
                'Não ouvi os cliques. Aproxime o fone do microfone e aumente o volume.'}
            </span>
          )}
        </div>
        {total !== null && (
          <p className={total > NOTICEABLE_MS ? 'text-amber-300' : 'text-lime-300'}>
            {total > NOTICEABLE_MS
              ? `Acima de ${NOTICEABLE_MS} ms dá para sentir o atraso. Quase tudo vem do sistema (ida e volta); o app soma ${fmtMs(app)}.`
              : 'Atraso baixo: não deve atrapalhar a cantar.'}
          </p>
        )}
      </div>
    </div>
  )
}
