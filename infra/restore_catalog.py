"""Reutiliza apenas os dados imutáveis do relatório de CAs. Nenhum código é importado."""
from __future__ import annotations
import base64
import hashlib
import json
from pathlib import Path
import re
import zipfile

MANIFEST_SHA = "fa3199be2b098e06629a9ec702d965c7043582d055cfdcbb943ff22fd4fdb5d0"
BOOTSTRAP_SHA = "733bbf2411f9e927f1c969e861c18c5ca5083881c8b29a677cea2b7366e227ba"
BOOTSTRAP_KEY = "EntregaEPI-backup-catalogo/" + BOOTSTRAP_SHA + ".bin"
BASE = "src/data/epi-report/"

def digest(data):
    return hashlib.sha256(data).hexdigest()

def validate(read, source, manifest_hash=MANIFEST_SHA):
    raw = read("manifest.json")
    if digest(raw) != manifest_hash:
        raise ValueError("Manifesto do catálogo não confere.")
    m = json.loads(raw)
    if (m["schemaVersion"] != 1 or m["sourceKind"] != "uploaded-relatorio-ca"
            or m["sourceSha256"] != source["sourceSha256"]
            or m["total"] != source["distinctCAs"]
            or m["index"]["sha256"] != source["indexSha256"]):
        raise ValueError("A origem do catálogo diverge do relatório aprovado.")
    files = {"manifest.json": raw}
    for item in [m["index"], *m["shards"]]:
        name = item["file"]
        if not re.fullmatch(r"(index|details-[0-9]+)\.json\.gz", name) or name in files:
            raise ValueError("Caminho de catálogo inválido.")
        body = read(name)
        if len(body) != item["sizeBytes"] or digest(body) != item["sha256"]:
            raise ValueError("O arquivo do catálogo está incompleto.")
        files[name] = body
    return files

def prepare(root: Path, backup: Path, private: Path, fetch):
    source = json.loads((root / "data/epi-report-source.json").read_bytes())
    with zipfile.ZipFile(backup) as z:
        if BASE + "manifest.json" in z.namelist():
            def previous(n):
                info = z.getinfo(BASE + n)
                if info.file_size > 8388608:
                    raise ValueError("Arquivo do catálogo excede o limite.")
                return z.read(info)
            files = validate(previous, source)
        else:
            # Recuperação única. Só aceita o envelope de dados fixado, cifrado em repouso.
            staging = private / "catalog-bootstrap.bin"
            try:
                meta = fetch(BOOTSTRAP_KEY, staging)
                if not meta or meta.get("ServerSideEncryption") != "aws:kms":
                    raise ValueError("Fonte privada do catálogo indisponível.")
                body = staging.read_bytes()
                if digest(body) != BOOTSTRAP_SHA:
                    raise ValueError("A cópia de recuperação do catálogo diverge.")
                payload = json.loads(body)
                files = validate(lambda n: base64.b64decode(payload[n], validate=True), source)
            finally:
                staging.unlink(missing_ok=True)
    dest = root / "backend" / BASE
    dest.mkdir(mode=0o700, parents=True, exist_ok=True)
    for n, data in files.items():
        (dest / n).write_bytes(data)
    return len(files)
