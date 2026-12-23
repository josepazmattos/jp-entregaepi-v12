"""Author a JP update. Read a dedicated signing key on stdin only. No endpoints or command lines come from the feed."""
from pathlib import Path
import base64, json, hashlib, time, sys, re, argparse
from cryptography.hazmat.primitives import hashes,serialization
from cryptography.hazmat.primitives.asymmetric import padding
ROOT=Path(__file__).resolve().parent

def main():
    p=argparse.ArgumentParser()
    p.add_argument('package',type=Path)
    p.add_argument('--build',required=True)
    p.add_argument('--version',required=True)
    p.add_argument('--previous',required=True,type=Path)
    a=p.parse_args()
    if not re.fullmatch('[0-9a-f]{40}',a.build):raise ValueError('invalid build')
    b=a.package.read_bytes()
    if not (b[:2]==b'MZ' and 100000<len(b)<=24*1024*1024):raise ValueError('Invalid repair package')
    now=int(time.time())
    data={'product':'jp-biometria/windows-amd64/stable/v1','version':a.version,'build':a.build,
          'sha256':hashlib.sha256(b).hexdigest(),'size':len(b),
          'issued':now,'expires':now+365*86400,'from':','.join(json.loads(a.previous.read_text()))}
    msg=json.dumps(data,separators=(',',':')).encode('ascii')
    if len(msg)>4096:raise ValueError('Manifest exceeds limit')
    key=serialization.load_pem_private_key(sys.stdin.buffer.read(),password=None)
    pub=key.public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)
    b64=lambda v:base64.b64encode(v).decode()
    public=ROOT/'release-public.b64'
    if public.exists() and public.read_text().strip()!=b64(pub):raise ValueError('Unrecognized signing key')
    signature=key.sign(msg,padding.PKCS1v15(),hashes.SHA256())
    key.public_key().verify(signature,msg,padding.PKCS1v15(),hashes.SHA256())
    if not public.exists():public.write_text(b64(pub)+'\n')
    (ROOT/'stable-v1.json').write_text(json.dumps({'payload':b64(msg),'signature':b64(signature)},separators=(',',':'))+'\n')
if __name__=='__main__':main()
