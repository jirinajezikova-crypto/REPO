import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[2]


class ReleaseArchiveTest(unittest.TestCase):
    def test_bundle_is_reproducible_and_keeps_existing_server_data(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)

            def build(directory):
                result = subprocess.run(
                    [sys.executable, str(ROOT / "tools/build_release.py"), "--out-dir", str(directory)],
                    cwd=ROOT, check=True, text=True, capture_output=True,
                )
                return Path(result.stdout.strip())

            first = build(base / "first")
            second = build(base / "second")
            self.assertEqual(first.name, second.name)
            self.assertEqual(first.read_bytes(), second.read_bytes())
            version = ElementTree.parse(ROOT / "TIZEN.ER" / "config.xml").getroot().attrib["version"]
            widget_name = f"TIZEN.ER-{version}-unsigned.wgt"

            target = base / "installation"
            server = target / "TIZEN-EPG"
            bridge = target / "ZMRD-TV"
            bridge.mkdir(parents=True)
            (bridge / "local-config.json").write_text('{"fixture":true}')
            (server / "DATA").mkdir(parents=True)
            (server / ".env").write_text("LOCAL_SETTINGS=fixture\n")
            (server / "DATA" / "existing.json").write_text('{"fixture":true}')
            with ZipFile(first) as archive:
                self.assertIsNone(archive.testzip())
                names = archive.namelist()
                art_names = {f"iptv-art/{kind}.png" for kind in (
                    "documentary", "entertainment", "general", "kids", "movies", "music",
                    "news", "public", "religious", "sports", "undefined",
                )}
                station_dir = ROOT / "Kodi" / "plugin.video.iptv_er" / "resources" / "media" / "stations"
                sources = json.loads((station_dir / "sources.json").read_bytes())
                station_index = {cid: f"iptv-art/stations/{cid}.png" for cid in sources}
                art_names.update(station_index.values())
                station_manifest = "iptv-art/stations/sources.json"
                self.assertEqual(set(names), {
                    "README.md", "SHA256SUMS.txt", "app/BUILD.md", "app/pair_tubehaus.py", "app/WIDGET.txt",
                    f"app/{widget_name}",
                    "TIZEN-EPG/docker-compose.yml", "TIZEN-EPG/compose.tubehaus.yml", "TIZEN-EPG/epg_server.py",
                    "TIZEN-EPG/tubehaus.py", "TIZEN-EPG/check_tubehaus.py", "TIZEN-EPG/YATSE.md", "TIZEN-EPG/TUBEHAUS.md",
                    "TIZEN-EPG/iptv-art/nova.m3u",
                    "TIZEN-EPG/watch_yatse.py",
                    "ZMRD-TV/Dockerfile", "ZMRD-TV/bridge.py", "ZMRD-TV/check.py",
                } | {"TIZEN-EPG/" + name for name in art_names | {station_manifest}})
                with ZipFile(BytesIO(archive.read(f"app/{widget_name}"))) as widget:
                    self.assertEqual(archive.read('app/WIDGET.txt').decode('ascii').strip(), widget_name)
                    self.assertIn(b'var bundled = null;', widget.read('tube-pair.js'))
                    self.assertEqual(archive.read('app/pair_tubehaus.py'), (ROOT / 'tools/pair_tubehaus.py').read_bytes())
                    nova_js = widget.read("nova.js").decode().split("var novaPlaylist = ", 1)[1].strip().removesuffix(";")
                    self.assertEqual(json.loads(nova_js).encode(), archive.read("TIZEN-EPG/iptv-art/nova.m3u"))
                    raw_index = widget.read("iptv-art/stations.js").decode().strip()
                    self.assertEqual(json.loads(raw_index.removeprefix("var iptvStationArt = ").removesuffix(";")),
                                     station_index)
                    self.assertEqual(widget.read(station_manifest), (station_dir / "sources.json").read_bytes())
                    self.assertEqual(archive.read("TIZEN-EPG/" + station_manifest), widget.read(station_manifest))
                    for name in art_names:
                        art = widget.read(name)
                        self.assertTrue(art.startswith(b"\x89PNG\r\n\x1a\n"))
                        self.assertEqual(art, archive.read("TIZEN-EPG/" + name))
                        if name.startswith("iptv-art/stations/"):
                            self.assertEqual(art, (station_dir / Path(name).name).read_bytes())
                for line in archive.read("SHA256SUMS.txt").decode().splitlines():
                    digest, name = line.split("  ", 1)
                    self.assertEqual(hashlib.sha256(archive.read(name)).hexdigest(), digest)
                archive.extractall(target)

            self.assertEqual((bridge / "local-config.json").read_text(), '{"fixture":true}')
            for name in ("Dockerfile", "bridge.py", "check.py"):
                self.assertEqual((bridge / name).read_bytes(), (ROOT / "ZMRD-TV" / name).read_bytes())
            self.assertEqual((server / ".env").read_text(), "LOCAL_SETTINGS=fixture\n")
            self.assertEqual((server / "DATA" / "existing.json").read_text(), '{"fixture":true}')
            self.assertEqual((server / "tubehaus.py").read_bytes(), (ROOT / "TIZEN-EPG" / "tubehaus.py").read_bytes())
            self.assertEqual((target / "app" / widget_name).read_bytes(),
                             (ROOT / "packages" / widget_name).read_bytes())

            overlay = "compose.tubehaus.yml"
            self.assertEqual((server / overlay).read_bytes(), (ROOT / "TIZEN-EPG" / overlay).read_bytes())

            env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1", PYTHONPATH=str(server))
            subprocess.run([
                sys.executable, "-c",
                "import epg_server as e; "
                "assert e.handle_jsonrpc_one({'method':'JSONRPC.Ping','id':1})['result']=='pong'; "
                "from pathlib import Path; "
                "channel={'num': 1, 'id': 'Sport1.sk@HD'}; "
                "e.load_lan_channels=lambda: [channel]; "
                "route=e.CHANNEL_ART.fullmatch(e.decode_kodi_image_path(e.kodi_channel_art(channel))); "
                "assert e.fetch_channel_art(route)[0]==Path('TIZEN-EPG/iptv-art/stations/Sport1.sk.png').read_bytes()",
            ], cwd=target, env=env, check=True)


if __name__ == "__main__":
    unittest.main()
