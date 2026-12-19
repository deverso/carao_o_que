import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'
import { isRemotePath } from './lib/remoteUrl'
import { ParticipantGate } from './participant/ParticipantGate'
import RemotePage from './pages/RemotePage'

// Sem roteador por enquanto: /remote é a tela do celular (o QR Code aponta para ela).
const remote = isRemotePath(window.location.pathname)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {remote ? (
      // No celular, a pessoa se identifica (nome + selfie) antes de escolher músicas.
      <ParticipantGate>
        <RemotePage />
      </ParticipantGate>
    ) : (
      <App />
    )}
  </StrictMode>,
)
