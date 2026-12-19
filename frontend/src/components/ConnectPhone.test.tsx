import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { json, stubFetch } from '../test/api'
import ConnectPhone from './ConnectPhone'

afterEach(() => vi.unstubAllGlobals())

describe('ConnectPhone', () => {
  it('mostra o QR Code e o endereço que o celular deve abrir', async () => {
    const fetchMock = stubFetch(() => json({ lan_ip: '192.168.0.10' }))
    const { container } = render(<ConnectPhone />)

    expect(await screen.findByText(/^http:\/\/192\.168\.0\.10(:\d+)?\/remote$/)).toBeInTheDocument()
    expect(container.querySelector('svg')).not.toBeNull()
    expect(fetchMock).toHaveBeenCalledWith('/api/network', expect.anything())
  })

  it('orienta a configurar KARAOKE_LAN_HOST quando o IP não foi detectado', async () => {
    stubFetch(() => json({ lan_ip: null }))
    const { container } = render(<ConnectPhone />)

    expect(await screen.findByRole('alert')).toHaveTextContent('KARAOKE_LAN_HOST')
    expect(container.querySelector('svg')).toBeNull()
  })

  it('mostra o erro quando o backend não responde', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    render(<ConnectPhone />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to fetch')
  })
})
