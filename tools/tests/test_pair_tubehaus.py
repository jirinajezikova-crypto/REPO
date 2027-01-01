import json
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
TOOL = ROOT / 'tools' / 'pair_tubehaus.py'


class PairWidgetTest(unittest.TestCase):
    def test_private_widget_uses_only_the_bridge_key_and_does_not_overwrite(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            widget, config, output = root / 'public.wgt', root / 'account.json', root / 'private.wgt'
            with ZipFile(widget, 'w') as archive:
                archive.writestr('tube-pair.js', (ROOT / 'TIZEN.ER' / 'tube-pair.js').read_bytes())
                archive.writestr('config.xml', b'<widget/>')
            config.write_text(json.dumps({'key':'fake-key', 'account':['fake-user', 'fake-password']}))
            original = widget.read_bytes()
            command = [sys.executable, str(TOOL), '--widget', str(widget), '--config', str(config), '--out', str(output)]
            result = subprocess.run(command, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertNotIn('fake-key', result.stdout + result.stderr)
            self.assertEqual(stat.S_IMODE(output.stat().st_mode), 0o600)
            with ZipFile(output) as archive:
                script = archive.read('tube-pair.js')
                self.assertIn(b'fake-key', script)
                self.assertNotIn(b'fake-user', script)
                self.assertNotIn(b'fake-password', script)
                self.assertEqual(archive.read('config.xml'), b'<widget/>')
                self.assertIsNone(archive.testzip())
            self.assertEqual(widget.read_bytes(), original)
            before = output.read_bytes()
            self.assertNotEqual(subprocess.run(command, capture_output=True).returncode, 0)
            self.assertEqual(output.read_bytes(), before)

    def test_invalid_key_or_address_never_creates_a_widget(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            widget, config, output = root / 'public.wgt', root / 'account.json', root / 'private.wgt'
            with ZipFile(widget, 'w') as archive:
                archive.writestr('tube-pair.js', (ROOT / 'TIZEN.ER' / 'tube-pair.js').read_bytes())
            for key, address in [('bad/key', 'http://server:58081'), ('fake-key', 'http://server/path')]:
                config.write_text(json.dumps({'key':key}))
                result = subprocess.run([sys.executable, str(TOOL), '--widget', str(widget), '--config', str(config),
                                         '--out', str(output), '--address', address], capture_output=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(output.exists())


if __name__ == '__main__':
    unittest.main()
