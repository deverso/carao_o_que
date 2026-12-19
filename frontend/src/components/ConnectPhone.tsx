import { QRCodeSVG } from 'qrcode.react'
import { useRemoteUrl } from '../hooks/useRemoteUrl'

/** Só o QR Code, sem texto (canto da tela cheia). */
export function CornerQr({ className = '' }: { className?: string }) {
  const state = useRemoteUrl()
  if (state.kind !== 'ok') return null
  return (
    <div className={`flex flex-col items-center gap-[0.6vh] ${className}`}>
      <p className="text-[2.2vh] font-semibold text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
        Escolha sua música
      </p>
      <div className="rounded-lg bg-white p-[0.8vh] shadow-lg">
        <QRCodeSVG
          value={state.url}
          size={256}
          level="M"
          bgColor="#ffffff"
          fgColor="#000000"
          title="QR Code para escolher músicas no celular"
          style={{ width: '13vh', height: '13vh', display: 'block' }}
        />
      </div>
    </div>
  )
}

/** Cartão com o QR Code que abre a escolha de música no celular (mesma rede Wi-Fi). */
export default function ConnectPhone() {
  const state = useRemoteUrl()

  return (
    <section
      aria-labelledby="connect-phone-title"
      className="rounded-lg border border-neutral-800 bg-neutral-900 p-4"
    >
      <h2 id="connect-phone-title" className="text-lg font-semibold">
        Escolher músicas pelo celular
      </h2>

      {state.kind === 'loading' && (
        <p className="mt-2 text-sm text-neutral-400">Gerando QR Code…</p>
      )}

      {state.kind === 'ok' && (
        <div className="mt-3 flex flex-col items-center gap-3 sm:flex-row sm:items-start">
          <div className="rounded-lg bg-white p-3">
            <QRCodeSVG
              value={state.url}
              size={176}
              level="M"
              bgColor="#ffffff"
              fgColor="#000000"
              title="QR Code para escolher músicas no celular"
            />
          </div>
          <div className="space-y-2 text-sm text-neutral-300">
            <p>Aponte a câmera do celular (ligado no mesmo Wi-Fi) para o QR Code.</p>
            <p className="break-all">
              Ou digite no celular: <code className="text-pink-300">{state.url}</code>
            </p>
            <p className="text-xs text-neutral-500">
              Não abriu? Confira o Wi-Fi e se o Firewall do Windows permite o Node.js em rede
              privada.
            </p>
          </div>
        </div>
      )}

      {state.kind === 'no-ip' && (
        <p role="alert" className="mt-2 text-sm text-amber-300">
          Não consegui descobrir o IP deste PC na rede. Defina <code>KARAOKE_LAN_HOST</code> em{' '}
          <code>backend/.env</code> (ex.: <code>192.168.0.10</code>) e reinicie o backend.
        </p>
      )}

      {state.kind === 'error' && (
        <p role="alert" className="mt-2 text-sm text-red-300">
          Não foi possível gerar o QR Code: {state.message}
        </p>
      )}
    </section>
  )
}
