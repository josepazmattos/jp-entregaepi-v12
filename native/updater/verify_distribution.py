"""Check the exact public package and stage it for the Windows integration tests."""
import hashlib
from pathlib import Path
import zipfile
import io
import base64
root = Path(__file__).resolve().parent
dist = root/'dist'
package = root/'release/JP-Biometria-Atualizador-1.0.0.zip'
assert __debug__
assert hashlib.sha256(package.read_bytes()).hexdigest() == 'aa9143d4e9e3b4ca2f4047604df4e56f595fdf32dab10d27d19275196134ae04'
with zipfile.ZipFile(package) as z:
    assert sorted(z.namelist()) == sorted(['JP-Atualizador.jar','Ativar.cmd','Desativar.cmd','LEIA-ME.txt'])
    for name in z.namelist():
        data = z.read(name)
        if name.endswith('.jar'):
            with zipfile.ZipFile(io.BytesIO(data)) as jar:
                assert jar.read('jp-release.der')==base64.b64decode((root/'release-public.b64').read_text())
                assert jar.testzip() is None
        else:
            assert data == (root/name).read_text(encoding='utf-8').replace('\n','\r\n').encode('utf-8')
        (dist/name).write_bytes(data)
print('Verified distribution',package.name)
