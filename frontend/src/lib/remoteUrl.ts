/** Caminho da tela de escolha de música no celular. */
export const REMOTE_PATH = '/remote'

type LocationLike = Pick<Location, 'protocol' | 'port'>

/**
 * URL que o celular abre: o IP do PC na LAN (vindo do backend) + a mesma porta/protocolo em que
 * esta página está rodando (o Vite repassa /api para o backend, então o celular só fala com ele).
 */
export function buildRemoteUrl(lanHost: string, location: LocationLike): string {
  const host = lanHost.includes(':') && !lanHost.startsWith('[') ? `[${lanHost}]` : lanHost
  const port = location.port ? `:${location.port}` : ''
  return `${location.protocol}//${host}${port}${REMOTE_PATH}`
}

export function isRemotePath(pathname: string): boolean {
  return pathname.replace(/\/+$/, '') === REMOTE_PATH
}
