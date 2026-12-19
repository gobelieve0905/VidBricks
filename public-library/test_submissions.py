import base64
import hashlib
import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest
import submissions as api


class TestInbox(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        api.STORE=Path(tmp.name)
        api.DB=api.STORE / 'pending.sqlite3'
        self.data=dict(title='点击',author='Kenney',source='Interface Sounds',license='CC0',confirmed=True,
                       ext='wav',bytes=base64.b64encode((Path(__file__).parent/'collection/k-click-001.wav').read_bytes()).decode())

    def test_queue(self):
        status,result=api.submit(self.data)
        self.assertEqual(status,201)
        self.assertEqual(result['status'],'pending')
        self.assertEqual(api.submit(self.data)[0],409)
        with sqlite3.connect(api.DB) as db:
            digest,meta,blob=db.execute('select digest,metadata,payload from pending').fetchone()
            self.assertEqual(digest,hashlib.sha256(blob).hexdigest())
            self.assertEqual(json.loads(meta)['author'],'Kenney')

    def test_reject(self):
        for delta in [dict(confirmed=False),dict(source=' '),dict(license=''),dict(ext='exe'),dict(ext='vbpack')]:
            with self.assertRaises(ValueError):
                api.submit({**self.data,**delta})
        self.assertFalse(api.DB.exists())

    def test_package(self):
        code="""import {pack} from './runtime/src/resource-package.mjs';
        process.stdout.write(pack({items:[{name:'示例',effect:{type:'pulse'}}],media:[]}));"""
        blob=subprocess.check_output(['node','--input-type=module','-e',code],cwd=Path(__file__).resolve().parents[1])
        api.check_package(blob,'vbeffect')
        for bad in [blob+b'x',blob[:-1],blob[:14]+b'0000'+blob[18:]]:
            with self.assertRaises(ValueError):
                api.check_package(bad,'vbeffect')
        with self.assertRaises(ValueError):
            api.check_package(blob,'vbcomponent')

if __name__=='__main__':
    unittest.main()
