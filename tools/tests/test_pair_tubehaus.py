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
    def test_bundled_tool_selects_its_widget_even_with_older_versions_present(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            bundle = Path(subprocess.run([sys.executable, str(ROOT / 'tools/build_release.py'), '--out-dir', str(root)],
                                         check=True, text=True, capture_output=True).stdout.strip())
            with ZipFile(bundle) as archive:
                names = ('app/pair_tubehaus.py', 'app/WIDGET.txt')
                name = archive.read('app/WIDGET.txt').decode('ascii').strip()
                for member in names + ('app/' + name,):
                    archive.extract(member, root)
            app = root / 'app'
            (app / 'TIZEN.ER-1.0.1-unsigned.wgt').write_bytes(b'not the bundled widget')
            config = root / 'account.json'
            config.write_text(json.dumps({'key':'fake-key', 'account':['fake-user', 'fake-password']}))
            command = [sys.executable, str(app / 'pair_tubehaus.py'), '--config', str(config)]
            result = subprocess.run(command, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            output = app / (name[:-13] + '-private.wgt')
            self.assertTrue(output.exists())
            self.assertEqual(stat.S_IMODE(output.stat().st_mode), 0o600)
            with ZipFile(output) as private, ZipFile(app / name) as public:
                self.assertEqual(private.read('config.xml'), public.read('config.xml'))
                self.assertIn(b'fake-key', private.read('tube-pair.js'))
                self.assertNotIn(b'fake-password', private.read('tube-pair.js'))
            before = output.read_bytes()
            self.assertNotEqual(subprocess.run(command, capture_output=True).returncode, 0)
            self.assertEqual(output.read_bytes(), before)
            (app / 'WIDGET.txt').write_text('../private.wgt')
            self.assertNotEqual(subprocess.run(command, capture_output=True).returncode, 0)

    def test_ticker_bundle_pairs_its_widget_and_preserves_manifest(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            bundle = Path(subprocess.run([sys.executable, str(ROOT / 'tools/build_release.py'),
                                          '--out-dir', str(root), '--ticker'],
                                         check=True, text=True, capture_output=True).stdout.strip())
            self.assertIn('-ticker-server-', bundle.name)
            with ZipFile(bundle) as archive:
                widget_name = archive.read('app/WIDGET.txt').decode('ascii').strip()
                self.assertTrue(widget_name.endswith('-ticker-unsigned.wgt'))
                standard_name = widget_name.replace('-ticker-unsigned.wgt', '-unsigned.wgt')
                self.assertNotIn('app/' + standard_name, archive.namelist())
                for member in ('app/pair_tubehaus.py', 'app/WIDGET.txt', 'app/' + widget_name):
                    archive.extract(member, root)
            app = root / 'app'
            (app / standard_name).write_bytes(b'wrong variant')
            config = root / 'account.json'
            config.write_text(json.dumps({'key': 'synthetic-ticker-key'}))
            result = subprocess.run([sys.executable, str(app / 'pair_tubehaus.py'), '--config', str(config)],
                                    capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            with ZipFile(app / widget_name.replace('-unsigned.wgt', '-private.wgt')) as paired, \
                    ZipFile(app / widget_name) as original:
                manifest = paired.read('config.xml')
                self.assertIn(b'http://samsung.com/category/ticker', manifest)
                self.assertEqual(manifest, original.read('config.xml'))
                self.assertIn(b'synthetic-ticker-key', paired.read('tube-pair.js'))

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
