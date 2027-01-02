#!/usr/bin/env python3
"""Build a Czech variant of a TubeHaus Next desktop package."""
import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

APP = Path("usr/lib/tubehaus-next")
OVERLAY = Path(__file__).resolve().parent
SERVER_DICTIONARY = OVERLAY.parent / "cs.js"
DESKTOP_DICTIONARY = OVERLAY / "desktop-cs.js"
STRING = r'"(?:[^"\\]|\\.)*"'
ENTRY = re.compile(rf'^\s*({STRING})\s*:\s*({STRING})\s*,?\s*$')
PLACEHOLDER = re.compile(r"\{\d\}")


def run(*command, **kwargs):
    return subprocess.run(command, check=True, text=True, **kwargs)


def dictionary(path):
    """Read translation data without running JavaScript."""
    if path.suffix == ".json":
        def unique(pairs):
            result = {}
            for key, value in pairs:
                if key in result:
                    raise ValueError(f"{path.name}: opakovaný klíč {key!r}")
                result[key] = value
            return result

        entries = json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique)
        if not isinstance(entries, dict) or not all(isinstance(v, str) for v in entries.values()):
            raise ValueError(f"{path.name}: očekávám objekt s textovými hodnotami")
        return entries

    entries = {}
    started = ended = False
    for number, line in enumerate(path.read_text(encoding="utf-8-sig").splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("//"):
            continue
        if not started and re.fullmatch(r"export\s+default\s*\{", line):
            started = True
        elif started and not ended and line in ("}", "};"):
            ended = True
        elif started and not ended and (match := ENTRY.fullmatch(line)):
            key, value = (json.loads(part) for part in match.groups())
            if key in entries:
                raise ValueError(f"{path.name}:{number}: opakovaný klíč {key!r}")
            entries[key] = value
        else:
            raise ValueError(f"{path.name}:{number}: nepodporovaný zápis slovníku; použijte JS ve formátu TubeHaus nebo JSON")
    if not ended or not entries:
        raise ValueError(f"{path.name}: chybí neprázdný export slovníku")
    return entries


def replace_once(text, pattern, replacement, filename):
    result, count = re.subn(pattern, replacement, text)
    if count != 1:
        raise ValueError(f"{filename}: očekávané místo pro úpravu nalezeno {count}×; zkontrolujte novou verzi")
    return result


def register_czech(app):
    i18n = app / "web/y/i18n.js"
    index = app / "web/index.html"
    loader = i18n.read_text(encoding="utf-8")
    if re.search(r'\[\s*["\']cs["\']\s*,', loader):
        raise ValueError("i18n.js už obsahuje češtinu; použijte čistý balík nebo ověřte vestavěný překlad")
    loader = replace_once(loader, r'(export const LANGS\s*=\s*\[)', r'\1\n  ["cs", "Čeština"],', i18n.name)
    loader = replace_once(loader, r'(const REGIONS\s*=\s*\{)', r'\1 cs: "CZ",', i18n.name)
    shell = replace_once(
        index.read_text(encoding="utf-8"),
        r'\bC\s*=\s*"((?:[a-z]{2} )*[a-z]{2})"(\.split\(" "\))',
        r'C="\1 cs"\2',
        index.name,
    )
    i18n.write_text(loader, encoding="utf-8")
    index.write_text(shell, encoding="utf-8")


def translate_desktop(app, staging):
    desk = app / "desk/desk.js"
    js = replace_once(desk.read_text(encoding="utf-8"), r'(const ko = [^\n]+;)',
                      r'\1\n  const cs = () => root.lang === "cs";', desk.name)
    for original, czech in [
        ("Minimize", "Minimalizovat"), ("Maximize", "Maximalizovat"),
        ("Close", "Zavřít"), ("Back", "Zpět"), ("Forward", "Vpřed"),
        ("Incognito", "Anonymní režim"), ("Settings", "Nastavení"),
    ]:
        js = replace_once(js, rf'\$\{{ko \? ("[^"\n]+") : "{original}"\}}',
                          lambda m: '${cs() ? "' + czech + '" : ' + m[0][2:],
                          desk.name)
    desk.write_text(js, encoding="utf-8")
    shortcut = staging / "usr/share/applications/tubehaus-next.desktop"
    entry = shortcut.read_text(encoding="utf-8")
    if re.search(r"^Comment\[cs\]=", entry, flags=re.M):
        raise ValueError(f"{shortcut.name}: český popis už existuje")
    entry = replace_once(entry, r'(?m)^Comment=[^\n]+$', r'\g<0>\nComment[cs]=YouTube bez reklam a účtu', shortcut.name)
    shortcut.write_text(entry, encoding="utf-8")


def write_catalog(app, custom):
    target = app / "web/y/lang/cs.js"
    if target.exists() or target.is_symlink():
        raise ValueError(f"{target.name} už existuje; použijte čistý balík nebo ověřte vestavěný překlad")
    english = dictionary(target.with_name("en.js"))
    translated = {}
    for path in [DESKTOP_DICTIONARY, SERVER_DICTIONARY, *([custom] if custom else [])]:
        source = dictionary(path)
        matching = source.keys() & english.keys()
        if not matching and path != DESKTOP_DICTIONARY:
            raise ValueError(f"{path.name}: žádný klíč neodpovídá slovníku desktopu")
        for key, value in source.items():
            if key not in english:
                continue
            if not value.strip() or Counter(PLACEHOLDER.findall(value)) != Counter(PLACEHOLDER.findall(english[key])):
                raise ValueError(f"{path.name}: prázdný překlad nebo jiné parametry pro {key!r} ({english[key]!r})")
            translated[key] = value
        print(f"{path.name}: použito {len(matching)} z {len(source)} položek.")
    target.write_text("export default " + json.dumps(translated, ensure_ascii=False, indent=2) + ";\n", encoding="utf-8")
    print(f"Čeština: {len(translated)} z {len(english)} položek; ostatní používají původní překlad.")


def write_checksums(staging):
    control = staging / "DEBIAN"
    lines = []
    for path in sorted(staging.rglob("*")):
        if not path.is_relative_to(control) and not path.is_symlink() and path.is_file():
            with path.open("rb") as file:
                digest = hashlib.file_digest(file, lambda: hashlib.md5(usedforsecurity=False)).hexdigest()
            lines.append(f"{digest}  {path.relative_to(staging).as_posix()}\n")
    (control / "md5sums").write_text("".join(lines), encoding="utf-8")


def build(source, output, custom, patches):
    def field(name):
        return run("dpkg-deb", "--field", source, name, capture_output=True).stdout.strip()

    if field("Package") != "tubehaus-next" or field("Architecture") != "amd64":
        raise ValueError("Očekávám originální desktopový balík tubehaus-next pro amd64.")
    version = field("Version")
    if not version or re.search(r"\+cs\d+$", version):
        raise ValueError("Jako vstup použijte originální balík bez přípony +cs.")
    if output.suffix != ".deb" or output == source or output.exists() or output.is_symlink():
        raise ValueError("Výstup musí být nový soubor .deb.")
    with tempfile.TemporaryDirectory(prefix=".tubehaus-cs-", dir=output.parent) as tmp:
        staging = Path(tmp) / "staging"
        run("dpkg-deb", "--raw-extract", source, staging)
        app = staging / APP
        register_czech(app)
        write_catalog(app, custom)
        translate_desktop(app, staging)
        if patches:
            # Treat app-relative paths the same even if the output sits inside a Git worktree.
            git_env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
            git_env["GIT_CEILING_DIRECTORIES"] = str(app.parent)
            for patch in patches:
                run("git", "apply", patch, cwd=app, env=git_env)
        control = staging / "DEBIAN/control"
        metadata = replace_once(control.read_text(encoding="utf-8"), r"(?m)^Version: [^\n]+$",
                                lambda _: f"Version: {version}+cs1", control.name)
        control.write_text(metadata, encoding="utf-8")
        write_checksums(staging)

        result = Path(tmp) / "result.deb"
        run("dpkg-deb", "--root-owner-group", "--build", staging, result)
        output.hardlink_to(result)
    print(f"Hotovo: {output}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package", type=Path, help="originální desktopový .deb pro amd64")
    parser.add_argument("-o", "--output", type=Path, help="výchozí: <vstup>-cs.deb")
    parser.add_argument("--dictionary", type=Path, help="vlastní cs.js nebo JSON s předností před slovníkem z repozitáře")
    parser.add_argument("--patch", action="append", type=Path, default=[],
                        help="další Git patch relativní ke kořeni aplikace; lze opakovat")
    args = parser.parse_args()
    source = args.package.resolve()
    output = (args.output or source.with_name(source.stem + "-cs.deb")).absolute()
    try:
        build(source, output, args.dictionary, [path.resolve() for path in args.patch])
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f"Chyba: {exc}\n")


if __name__ == "__main__":
    main()
