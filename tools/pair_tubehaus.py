#!/usr/bin/env python3
"""Create a private unsigned WGT with the existing ZMRD-TV bridge key."""
import argparse
import json
import os
import re
import secrets
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, BadZipFile, ZipFile

MARKER = b'var bundled = null;'
ADDRESS = re.compile(r'^https?://(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\])(?::\d{1,5})?$')
KEY = re.compile(r'^[A-Za-z0-9_-]{1,128}$')
WIDGET_NAME = re.compile(r'^TIZEN\.ER-\d+\.\d+\.\d+(?:-ticker)?-unsigned\.wgt$')


def bundled_widget():
    directory = Path(__file__).resolve().parent
    try:
        name = (directory / 'WIDGET.txt').read_text(encoding='ascii').strip()
    except OSError as exc:
        raise ValueError('Není dostupný WIDGET.txt; zadejte cestu pomocí --widget.') from exc
    if not WIDGET_NAME.fullmatch(name):
        raise ValueError('WIDGET.txt nemá platný název aplikace; použijte --widget.')
    return directory / name


def make_widget(widget, config, output, address=''):
    address = address.strip().rstrip('/')
    if address and not ADDRESS.fullmatch(address):
        raise ValueError('Neplatná adresa mostu; použijte například http://server:58081.')
    data = json.loads(config.read_text(encoding='utf-8'))
    code = data.get('key') if isinstance(data, dict) else None
    if not isinstance(code, str) or not KEY.fullmatch(code):
        raise ValueError('JSON neobsahuje platnou položku key.')
    if widget.resolve() == output.resolve():
        raise ValueError('Výstup musí být jiný soubor než vstupní WGT.')
    with ZipFile(widget) as src:
        members = src.infolist()
        names = [member.filename for member in members]
        if len(names) != len(set(names)) or names.count('tube-pair.js') != 1:
            raise ValueError('Vstupní WGT neobsahuje podporované nastavení párování.')
        if any(re.fullmatch(r'(?:author-signature|signature\d+)\.xml', name, re.I) for name in names):
            raise ValueError('Použijte nepodepsané WGT; Apps2Samsung podepíše nový balíček.')
        template = src.read('tube-pair.js')
        if template.count(MARKER) != 1:
            raise ValueError('Vstupní WGT již bylo upraveno nebo má neznámý formát.')
        config_js = json.dumps({'id': secrets.token_hex(16), 'address': address, 'code': code},
                               ensure_ascii=True, separators=(',', ':')).encode('ascii')
        personalized = template.replace(MARKER, b'var bundled = ' + config_js + b';')
        # Exclusive creation and restrictive permissions protect the private key and existing files.
        fd = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(fd, 'wb') as stream, ZipFile(stream, 'w', compression=ZIP_DEFLATED) as dst:
                for member in members:
                    dst.writestr(member, personalized if member.filename == 'tube-pair.js' else src.read(member))
        except BaseException:
            output.unlink(missing_ok=True)
            raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--widget', type=Path, help='původní nepodepsané WGT; výchozí je aplikace z tohoto balíčku')
    parser.add_argument('--config', type=Path, required=True, help='soukromý JSON používaný mostem ZMRD-TV')
    parser.add_argument('--out', type=Path, help='nový soukromý WGT, který ještě neexistuje')
    parser.add_argument('--address', default='', help='adresa mostu; výchozí je adresa EPG na portu 58081')
    args = parser.parse_args()
    try:
        widget = args.widget or bundled_widget()
        name = widget.name
        output = args.out or widget.with_name((name[:-13] if name.endswith('-unsigned.wgt') else widget.stem) + '-private.wgt')
        make_widget(widget, args.config, output, args.address)
    except (OSError, ValueError, BadZipFile) as exc:
        print('WGT se nepodařilo připravit:', exc, file=sys.stderr)
        return 1
    print('Soukromé WGT je připraveno:', output)
    print('Nezveřejňujte jej: obsahuje klíč mostu. Nainstalujte jej přes Apps2Samsung.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
