import base64
import json
import unittest
import restore_catalog as catalog

class Integrity(unittest.TestCase):
    def fixture(self):
        raw = b"catalogo de teste"
        meta = dict(file="index.json.gz", sha256=catalog.digest(raw), sizeBytes=len(raw))
        manifest = dict(schemaVersion=1,sourceKind="uploaded-relatorio-ca",sourceSha256="abc",
                        total=1,index=meta,shards=[])
        source = dict(sourceSha256="abc",distinctCAs=1,indexSha256=meta["sha256"])
        return manifest, source, raw
    def test_data_only_and_verified(self):
        m,s,b=self.fixture()
        data=json.dumps(m).encode()
        read={"manifest.json":data,"index.json.gz":b}.__getitem__
        self.assertEqual(len(catalog.validate(read,s,catalog.digest(data))),2)
        with self.assertRaises(ValueError):
            catalog.validate(read,s)
        with self.assertRaises(ValueError):
            catalog.validate(lambda n:data if n=="manifest.json" else b"outro",s,catalog.digest(data))
    def test_no_path_outside(self):
        m,s,b=self.fixture()
        m["index"]["file"]="../app.js"
        data=json.dumps(m).encode()
        with self.assertRaises(ValueError):
            catalog.validate(lambda n:data if n=="manifest.json" else b,s,catalog.digest(data))
