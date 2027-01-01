#!/usr/bin/env python3
"""Check a Redirector release ZIP against its source and test the packaged files."""

import argparse
import json
import os
import stat
import subprocess
from pathlib import Path, PurePosixPath
from tempfile import TemporaryDirectory
from zipfile import BadZipFile, ZipFile

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'Chrome' / 'ZMRD-HAUS-Redirector'


def check(archive):
    version = json.loads((SOURCE / 'manifest.json').read_text(encoding='utf-8'))['version']
    if archive.name != f'{SOURCE.name}-{version}.zip':
        raise ValueError(f'ZIP filename must match manifest version {version}')
    expected = {p.relative_to(SOURCE.parent).as_posix(): p for p in SOURCE.rglob('*')
                if p.is_file() and not any(part.startswith('.') or part == '__pycache__'
                                           for part in p.relative_to(SOURCE).parts)}
    directories = {f'{parent}/' for name in expected for parent in PurePosixPath(name).parents
                   if parent != PurePosixPath('.')}
    with ZipFile(archive) as bundle, TemporaryDirectory(prefix='redirector-zip-') as tmp:
        entries = bundle.infolist()
        names = {entry.filename for entry in entries}
        if len(names) != len(entries):
            raise ValueError('ZIP contains duplicate paths')
        missing = expected.keys() - names
        unexpected = names - expected.keys() - directories
        if missing or unexpected:
            raise ValueError(f'ZIP contents differ: missing {sorted(missing)}, unexpected {sorted(unexpected)}')
        for entry in entries:
            if stat.S_ISLNK(entry.external_attr >> 16):
                raise ValueError(f'ZIP contains a symbolic link: {entry.filename}')
            if entry.is_dir():
                continue
            data = bundle.read(entry)
            if data != expected[entry.filename].read_bytes():
                raise ValueError(f'ZIP file differs from source: {entry.filename}')
            target = Path(tmp) / entry.filename
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        subprocess.run(['node', '--test', 'Chrome/tests/redirector.test.mjs'], cwd=ROOT, check=True,
                       env={**os.environ, 'REDIRECTOR_BUNDLE_DIR': str(Path(tmp) / SOURCE.name)})
    print(f'{archive.name}: {len(expected)} files match source and packaged tests pass')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    try:
        check(parser.parse_args().archive)
    except (BadZipFile, KeyError, OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f'{error}\n')
