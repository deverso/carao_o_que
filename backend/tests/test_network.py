from __future__ import annotations

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.services import network
from app.services.container import build_services


class FakeSocket:
    """Imita o socket UDP: `connect` só escolhe a interface, `getsockname` revela o IP."""

    ip = "192.168.0.15"

    def __init__(self, *args, **kwargs) -> None:
        pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def connect(self, addr) -> None:
        pass

    def getsockname(self):
        return (self.ip, 54321)


def test_detect_lan_ip_uses_default_route_interface(monkeypatch):
    monkeypatch.setattr(network.socket, "socket", FakeSocket)
    assert network.detect_lan_ip() == "192.168.0.15"


def test_detect_lan_ip_ignores_loopback_and_falls_back_to_hostname(monkeypatch):
    class Loopback(FakeSocket):
        ip = "127.0.0.1"

    monkeypatch.setattr(network.socket, "socket", Loopback)
    monkeypatch.setattr(network.socket, "gethostbyname", lambda _: "10.0.0.7")
    assert network.detect_lan_ip() == "10.0.0.7"


def test_detect_lan_ip_returns_none_when_offline(monkeypatch):
    class Offline(FakeSocket):
        def connect(self, addr) -> None:
            raise OSError("Network is unreachable")

    def no_host(_):
        raise OSError("sem nome")

    monkeypatch.setattr(network.socket, "socket", Offline)
    monkeypatch.setattr(network.socket, "gethostbyname", no_host)
    assert network.detect_lan_ip() is None


def test_override_wins_over_detection(monkeypatch):
    monkeypatch.setattr(network.socket, "socket", FakeSocket)
    assert network.resolve_lan_host("  10.1.2.3 ") == "10.1.2.3"
    assert network.resolve_lan_host("") == "192.168.0.15"
    assert network.resolve_lan_host(None) == "192.168.0.15"


def test_api_network_reports_override(tmp_path, searcher, downloader, separator):
    settings = Settings(cache_dir=tmp_path / "cache", lan_host="192.168.1.50")
    services = build_services(
        settings, downloader=downloader, separator=separator, searcher=searcher
    )
    with TestClient(create_app(settings, services)) as client:
        assert client.get("/api/network").json() == {"lan_ip": "192.168.1.50"}


def test_api_network_reports_detected_ip(client, monkeypatch):
    monkeypatch.setattr(network.socket, "socket", FakeSocket)
    assert client.get("/api/network").json() == {"lan_ip": "192.168.0.15"}
