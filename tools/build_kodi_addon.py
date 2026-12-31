#!/usr/bin/env python3
"""Build the standalone IPTV.ER installer, with one top-level addon directory."""

import argparse
import re
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ADDON = Path(__file__).resolve().parents[1] / 'Kodi' / 'plugin.video.iptv_er'


def build(output_dir):
    manifest = ElementTree.parse(ADDON / 'addon.xml').getroot()
    version = manifest.attrib['version']
    if manifest.attrib['id'] != ADDON.name or not re.fullmatch(r'\d+\.\d+\.\d+', version):
        raise ValueError('Invalid addon ID or version')
    output_dir.mkdir(parents=True, exist_ok=True)
    archive = output_dir / f'{ADDON.name}-{version}.zip'
    paths = [p for p in ADDON.rglob('*') if p.is_file()
             and not any(part.startswith('.') or part == '__pycache__' for part in p.relative_to(ADDON).parts)
             and p.suffix != '.pyc']
    with ZipFile(archive, 'w') as bundle:
        for path in sorted(paths):
            entry = ZipInfo(path.relative_to(ADDON.parent).as_posix())
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            bundle.writestr(entry, path.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)
    return archive


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out-dir', type=Path, required=True)
    print(build(parser.parse_args().out_dir))
