import subprocess
from pathlib import Path

import pytest

from app.config import Settings
from app.services import separator as sep_module
from app.services.separator import DemucsSeparator, SeparationError


@pytest.fixture
def fake_demucs(monkeypatch):
    """Finge que o Demucs está instalado e registra os dispositivos chamados."""
    monkeypatch.setattr(sep_module.importlib.util, "find_spec", lambda name: object())
    calls: list[str] = []

    def install(fail_on: set[str]):
        def fake_run(cmd, **kwargs):
            device = cmd[cmd.index("-d") + 1]
            calls.append(device)
            if device in fail_on:
                return subprocess.CompletedProcess(cmd, 1, "", "CUDA out of memory")
            out = Path(cmd[cmd.index("-o") + 1]) / "htdemucs"
            out.mkdir(parents=True, exist_ok=True)
            (out / "no_vocals.wav").write_bytes(b"RIFFinstrumental")
            return subprocess.CompletedProcess(cmd, 0, "", "")

        monkeypatch.setattr(sep_module.subprocess, "run", fake_run)

    return calls, install


def test_gpu_failure_falls_back_to_cpu(tmp_path, fake_demucs):
    calls, install = fake_demucs
    install({"cuda"})
    source = tmp_path / "source.webm"
    source.write_bytes(b"x")
    out = tmp_path / "instrumental.wav"

    used = DemucsSeparator(Settings(demucs_device="cuda")).separate(source, out)

    assert used == "cpu"
    assert calls == ["cuda", "cpu"]
    assert out.read_bytes() == b"RIFFinstrumental"
    assert not list(tmp_path.glob("demucs-*"))


def test_cpu_failure_is_reported(tmp_path, fake_demucs):
    calls, install = fake_demucs
    install({"cpu"})
    source = tmp_path / "source.webm"
    source.write_bytes(b"x")
    with pytest.raises(SeparationError, match="cpu"):
        DemucsSeparator(Settings(demucs_device="cpu")).separate(source, tmp_path / "i.wav")
    assert calls == ["cpu"]


def test_missing_demucs_has_clear_message(tmp_path, monkeypatch):
    monkeypatch.setattr(sep_module.importlib.util, "find_spec", lambda name: None)
    with pytest.raises(SeparationError, match="pip install"):
        DemucsSeparator(Settings()).separate(tmp_path / "s.webm", tmp_path / "i.wav")
