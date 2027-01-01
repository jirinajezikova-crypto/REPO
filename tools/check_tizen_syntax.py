#!/usr/bin/env python3
"""Check ES5 syntax and function declarations unsupported by older Tizen engines.

Run with Acorn on PATH, for example:
  npm exec --offline --package acorn -- python3 tools/check_tizen_syntax.py TIZEN.ER/tube.js
"""
import json
import subprocess
import sys
from pathlib import Path


def check(path):
    parsed = subprocess.run(
        ['acorn', '--ecma5', '--locations', '--compact', str(path)],
        capture_output=True, text=True, check=True,
    )
    root = json.loads(parsed.stdout)
    errors = []

    def walk(node, parent=None, grandparent=None):
        if isinstance(node, list):
            for child in node:
                walk(child, parent, grandparent)
        elif isinstance(node, dict):
            if node.get('type') == 'FunctionDeclaration' and parent:
                is_body = (parent.get('type') == 'BlockStatement' and grandparent and
                           grandparent.get('type') in ('FunctionDeclaration', 'FunctionExpression') and
                           grandparent.get('body') is parent)
                if parent.get('type') != 'Program' and not is_body:
                    errors.append(node['loc']['start']['line'])
            for value in node.values():
                if isinstance(value, (dict, list)):
                    walk(value, node, parent)

    walk(root)
    return errors


def main(paths):
    if not paths:
        print('Pass one or more JavaScript files.', file=sys.stderr)
        return 2
    failed = False
    for name in paths:
        try:
            errors = check(Path(name))
        except (OSError, subprocess.CalledProcessError, ValueError) as exc:
            print(f'{name}: ES5 parsing failed: {exc}', file=sys.stderr)
            failed = True
            continue
        for line in errors:
            print(f'{name}:{line}: function declaration inside a block', file=sys.stderr)
            failed = True
    if not failed:
        print(f'ES5 and block function checks passed: {len(paths)} scripts')
    return int(failed)


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
