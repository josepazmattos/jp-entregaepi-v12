"""Compile for the JP Java 8 runtime. The Windows package contains only JP code and a public key."""
from pathlib import Path
import os, subprocess, tempfile, zipfile, base64, hashlib, json, sys
ROOT = Path(__file__).resolve().parent
DIST = ROOT/'dist'
def write(z, name, data):
    info = zipfile.ZipInfo(name, (2026,1,1,0,0,0))
    info.compress_type = zipfile.ZIP_DEFLATED
    z.writestr(info,data)

def main():
    java=os.environ.get('JAVA_BIN','java')
    boot=os.getenv('JP_JAVA8_BOOT')
    opts=['-source','8','-target','8','-bootclasspath',boot] if boot else ['--release','8']
    DIST.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory() as t:
        prog=['Updates','JPAtualizador','UpdatesTest']
        if (ROOT/'ReleaseTest.java').exists(): prog.append('ReleaseTest')
        sources=[str(ROOT.parent/'biometria/java/Json.java')]+[str(ROOT/(n+'.java')) for n in prog]
        subprocess.run([java,'-m','jdk.compiler/com.sun.tools.javac.Main',*opts,'-encoding','UTF-8','-d',t,*sources],check=True)
        subprocess.run([java,'-cp',t,'UpdatesTest'],check=True,timeout=40)
        if '--test-only' in sys.argv: return
        public=base64.b64decode((ROOT/'release-public.b64').read_text().strip(),validate=True)
        (Path(t)/'jp-release.der').write_bytes(public)
        subprocess.run([java,'-cp',t,'ReleaseTest',str(ROOT/'stable-v1.json')],check=True,timeout=20)
        jar=DIST/'JP-Atualizador.jar'
        with zipfile.ZipFile(jar,'w') as z:
            write(z,'META-INF/MANIFEST.MF',b'Manifest-Version: 1.0\r\nMain-Class: JPAtualizador\r\n\r\n')
            write(z,'jp-release.der',public)
            for f in sorted(Path(t).glob('*.class')):
                if f.stem.split('$')[0] not in ('Updates','JPAtualizador','Json'):continue
                b=f.read_bytes()
                if b[:4]!=bytes.fromhex('cafebabe') or b[6:8]!=b'\x004':raise ValueError('Not Java 8')
                write(z,f.name,b)
        release=DIST/'JP-Biometria-Atualizador-1.0.0.zip'
        with zipfile.ZipFile(release,'w') as z:
            write(z,jar.name,jar.read_bytes())
            for name in ['Ativar.cmd','Desativar.cmd','LEIA-ME.txt']:
                write(z,name,(ROOT/name).read_text(encoding='utf-8').replace('\n','\r\n').encode('utf-8'))
        summary={p.name:{'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'size':p.stat().st_size} for p in (jar,release)}
        print(json.dumps(summary))
if __name__=='__main__':main()
