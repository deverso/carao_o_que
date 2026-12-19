"""Descoberta do endereço do PC na rede local (para o QR Code apontar para o celular)."""

from __future__ import annotations

import ipaddress
import socket


def _usable(ip: str) -> bool:
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return False
    return addr.version == 4 and not (addr.is_loopback or addr.is_unspecified or addr.is_link_local)


def detect_lan_ip() -> str | None:
    """IPv4 da interface que sai para a rede (a da rota padrão).

    Um socket UDP "conectado" só escolhe a interface de saída; nenhum pacote é enviado.
    """
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("10.255.255.255", 1))
            ip = sock.getsockname()[0]
        if _usable(ip):
            return ip
    except OSError:
        pass
    try:
        ip = socket.gethostbyname(socket.gethostname())
    except OSError:
        return None
    return ip if _usable(ip) else None


def resolve_lan_host(override: str | None) -> str | None:
    """O override (KARAOKE_LAN_HOST) vale sempre; sem ele, detecta sozinho."""
    if override and override.strip():
        return override.strip()
    return detect_lan_ip()
