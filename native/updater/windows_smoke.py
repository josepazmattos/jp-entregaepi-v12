"""Exercise updater opt-in on a disposable GitHub Windows runner, without USB."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parent
URL = ('https://www.jptreinamentos.com.br/EntregaEPI/updates/'
       '12.10.1-unico1/JP-Biometria-Instalador-Unico.exe')
SHA = 'd45dba66241ad4a5b13b49a99e7ecf6b115290bf7aa84902d19630706f50e072'


def main():
    if (not __debug__ or os.name != 'nt' or os.getenv('GITHUB_ACTIONS') != 'true'
            or os.getenv('RUNNER_ENVIRONMENT') != 'github-hosted'
            or os.getenv('GITHUB_REPOSITORY') != 'josepazmattos/jp-entregaepi-v12'):
        raise SystemExit('Only disposable GitHub-hosted Windows runners are allowed.')
    import winreg
    sys.path.insert(0, str(ROOT.parents[1] / 'infra'))
    from windows_biometria_smoke import (LocalControl, expected_registry, protocol_tree,
                                         read_test_key, require_empty_registry, run_value)
    from windows_silent_start_smoke import invoke_install, shutdown

    local = Path(os.environ['LOCALAPPDATA'])
    home = local / 'JP' / 'Biometria'
    runtime = local / 'Programs' / 'Eclipse Adoptium' / 'jp-biometria-jre8u504b01'
    java, javaw = (runtime / 'bin' / name for name in ('java.exe', 'javaw.exe'))
    jar = ROOT / 'dist' / 'JP-Atualizador.jar'
    installed = home / jar.name
    assert local.is_absolute() and not home.exists() and not runtime.exists()
    require_empty_registry()
    assert jar.is_file() and jar.stat().st_size > 0
    with tempfile.TemporaryDirectory() as tmp:
        with urllib.request.urlopen(URL, timeout=120) as response:
            data = response.read(64 * 1024 * 1024)
        assert len(data) == 58881775 and hashlib.sha256(data).hexdigest() == SHA
        exe = Path(tmp) / 'JP-Instalador.exe'
        exe.write_bytes(data)
        result = invoke_install(exe)  # --install-quiet expects READER_NOT_FOUND
        assert result['version'] == '12.10.1-unico1'
    key = home / 'control.key'
    control = LocalControl(read_test_key(key))
    launcher = home / 'JPBiometria.exe'
    tree, original = expected_registry(launcher)
    enabled = (winreg.REG_SZ, f'"{javaw}" -jar "{installed}" --start')
    protected = [key, launcher, home / 'JPBiometriaAgent.jar']
    snapshot = {p: hashlib.sha256(p.read_bytes()).digest() for p in protected}

    def unchanged():
        assert all(hashlib.sha256(p.read_bytes()).digest() == h for p, h in snapshot.items())
        assert protocol_tree() == tree and control.owned() == initial

    def invoke(mode):
        # Refuse external HTTPS for this JVM only, leaving loopback usable.
        if mode in ('--enable','--disable'):
            cmd = 'Ativar.cmd' if mode == '--enable' else 'Desativar.cmd'
            env = dict(os.environ, JAVA_TOOL_OPTIONS='-Dhttps.proxyHost=127.0.0.1 -Dhttps.proxyPort=1')
            subprocess.run([os.environ['COMSPEC'], '/d', '/c', cmd, '/quiet'], cwd=jar.parent,
                           env=env, timeout=90, check=True)
            return
        program, payload = javaw, installed
        subprocess.run([program, '-Dhttps.proxyHost=127.0.0.1', '-Dhttps.proxyPort=1',
                        '-jar', payload, mode], timeout=90, check=True, capture_output=True)

    try:
        initial = control.owned()
        assert len(initial) == 1 and initial[0]['version'] == '12.10.1'
        assert java.is_file() and javaw.is_file() and run_value() == original
        assert protocol_tree() == tree
        for mode in ('--enable', '--enable', '--start'):
            invoke(mode)
            assert run_value() == enabled and installed.read_bytes() == jar.read_bytes()
            unchanged()
        invoke('--disable')
        assert run_value() == original
        unchanged()
        print(json.dumps({'passed': True, 'offlineStart': True, 'sameAgent': True,
                          'autorunRestored': True, 'physicalReaderTested': False}))
    finally:
        shutdown(control)  # Authenticated cleanup of the isolated CI instance only.


if __name__ == '__main__':
    main()
