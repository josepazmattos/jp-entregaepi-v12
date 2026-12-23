"""Run after windows_smoke.py on the same disposable CI VM. No real reader."""
import base64
import hashlib
import json
import io
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parent

# Compiled separately in a temporary directory. The code being exercised and
# the pinned release key both come from the installed JAR, not test classes.
HARNESS = """
import java.nio.file.*;
import java.time.Instant;
public final class MigrationTest {
    public static void main(String[] args) throws Exception {
        JPAtualizador pc = new JPAtualizador();
        if (!pc.enabled() || !Files.isSameFile(pc.source, pc.installed))
            throw new AssertionError("Updater not activated");
        Updates.Release release = Updates.verify(Files.readAllBytes(Paths.get(args[0])),
            Updates.publicKey(), Instant.now().getEpochSecond());
        if (!release.version.equals("12.10.1")) throw new AssertionError("Unexpected release");
        String outcome = Updates.apply(pc.dir, pc, release);
        if (!outcome.equals(args[1])) throw new AssertionError(outcome);
        System.out.println(outcome);
    }
}
"""


def main():
    if (not __debug__ or os.name != 'nt' or os.getenv('GITHUB_ACTIONS') != 'true'
            or os.getenv('RUNNER_ENVIRONMENT') != 'github-hosted'
            or os.getenv('GITHUB_REPOSITORY') != 'josepazmattos/jp-entregaepi-v12'):
        raise SystemExit('Only disposable GitHub-hosted Windows runners are allowed.')
    import winreg
    sys.path.insert(0, str(ROOT.parents[1] / 'infra'))
    from windows_biometria_smoke import (LocalControl, expected_registry, protocol_tree,
                                         read_test_key, run_value)
    from windows_silent_start_smoke import BASE_URL, BASE_SHA, invoke_install, shutdown

    local = Path(os.environ['LOCALAPPDATA'])
    home = local / 'JP' / 'Biometria'
    java = local / 'Programs/Eclipse Adoptium/jp-biometria-jre8u504b01/bin/java.exe'
    javaw = java.with_name('javaw.exe')
    dist = ROOT / 'dist/JP-Atualizador.jar'
    installed = home / dist.name
    exe = home / 'JPBiometria.exe'
    key = home / 'control.key'
    tree, original = expected_registry(exe)
    enabled = (winreg.REG_SZ, f'"{javaw}" -jar "{installed}" --start')
    initial_key = read_test_key(key)
    control = LocalControl(initial_key)
    sha = lambda data: hashlib.sha256(data).hexdigest()
    manifest = ROOT / 'stable-v1.json'
    release = json.loads(base64.b64decode(json.loads(manifest.read_bytes())['payload'], validate=True))
    assert release['version'] == '12.10.1' and sha(exe.read_bytes()) == release['sha256']
    assert run_value() == original and protocol_tree() == tree and not control.owned()
    assert not (home / 'update.version').exists() and dist.is_file()

    def toggle(mode):
        subprocess.run([java, '-Dhttps.proxyHost=127.0.0.1', '-Dhttps.proxyPort=1',
                        '-jar', dist, mode], check=True, timeout=90)

    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        helper = folder / 'MigrationTest.java'
        helper.write_text(HARNESS, encoding='utf-8')
        subprocess.run(['javac', '--release', '8', '-cp', dist, '-d', folder, helper],
                       cwd=folder, check=True, timeout=60)

        def apply(expected):
            subprocess.run([java, '-cp', os.pathsep.join(map(str, (installed, folder))),
                            'MigrationTest', manifest, expected], cwd=folder, check=True, timeout=330)

        old = folder / 'previous.exe'
        standalone = '--bio1' in sys.argv
        url = ('https://www.jptreinamentos.com.br/EntregaEPI/updates/12.10.0-bio1/'
               'JP-Biometria-Setup-12.10.0-bio1.exe') if standalone else BASE_URL
        with urllib.request.urlopen(url, timeout=120) as response:
            payload = response.read(100 * 1024 * 1024)
        if standalone:
            digest = sha(payload)
            assert digest == '06ebfae6a62bc2184d1bf8f5de24cd93db66f7da910ff92cf00b87a111c7d1ef'
        else:
            assert sha(payload) == BASE_SHA
            with zipfile.ZipFile(io.BytesIO(payload)) as z:
                digest = sha(z.read('agent.exe'))
        old.write_bytes(payload)
        print('Original agent SHA-256', digest)
        item = '12.10.0:' + digest
        assert item in json.loads((ROOT / 'previous.json').read_bytes())
        assert item in release['from'].split(',')
        try:
            if standalone:
                proc = subprocess.run([old, '--install-quiet'], capture_output=True, timeout=240, check=True)
                assert json.loads(proc.stdout.decode().strip().splitlines()[-1])['version'] == '12.10.0-bio1'
            else:
                assert invoke_install(old)['version'] == '12.10.0-unico1'
            assert sha(exe.read_bytes()) == digest and read_test_key(key) == initial_key
            before = control.owned()
            assert len(before) == 1 and before[0]['version'].startswith('12.10.0')
            toggle('--enable')
            assert run_value() == enabled and installed.read_bytes() == dist.read_bytes()
            apply('ADIADO_EM_USO')
            assert control.owned() == before and sha(exe.read_bytes()) == digest
            shutdown(control)
            apply('INSTALADO')  # HTTPS, signature, payload, installer and receipt are all real.
            after = control.owned()
            assert len(after) == 1 and after[0]['version'] == release['version']
            assert after[0]['buildSha'] == release['build'] and sha(exe.read_bytes()) == release['sha256']
            assert read_test_key(key) == initial_key and run_value() == enabled and protocol_tree() == tree
            assert (home / 'update.version').read_text().strip() == release['version']
            assert sha((home / 'JP-Versao-Anterior' / exe.name).read_bytes()) == digest
            apply('ATUALIZADO')
            assert control.owned() == after
        finally:
            try:
                if run_value() == enabled:
                    toggle('--disable')
                assert run_value() == original and protocol_tree() == tree and read_test_key(key) == initial_key
            finally:
                shutdown(control)
        print(json.dumps({'migration': before[0]['version'] + ' -> 12.10.1', 'passed': True, 'physicalReaderTested': False}))


if __name__ == '__main__':
    main()
