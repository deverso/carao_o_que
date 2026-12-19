import { describe, expect, it } from 'vitest'
import { buildRemoteUrl, isRemotePath } from './remoteUrl'

describe('buildRemoteUrl', () => {
  it('usa o IP da LAN com a porta e o protocolo da página atual', () => {
    expect(buildRemoteUrl('192.168.0.10', { protocol: 'http:', port: '5173' })).toBe(
      'http://192.168.0.10:5173/remote',
    )
  })

  it('omite a porta quando a página está na porta padrão', () => {
    expect(buildRemoteUrl('meu-pc.local', { protocol: 'https:', port: '' })).toBe(
      'https://meu-pc.local/remote',
    )
  })

  it('coloca IPv6 entre colchetes', () => {
    expect(buildRemoteUrl('fd00::1', { protocol: 'http:', port: '5173' })).toBe(
      'http://[fd00::1]:5173/remote',
    )
    expect(buildRemoteUrl('[fd00::1]', { protocol: 'http:', port: '5173' })).toBe(
      'http://[fd00::1]:5173/remote',
    )
  })
})

describe('isRemotePath', () => {
  it('reconhece /remote com ou sem barra final', () => {
    expect(isRemotePath('/remote')).toBe(true)
    expect(isRemotePath('/remote/')).toBe(true)
  })

  it('não confunde outras rotas', () => {
    expect(isRemotePath('/')).toBe(false)
    expect(isRemotePath('/remote/outra')).toBe(false)
    expect(isRemotePath('/remoto')).toBe(false)
  })
})
