#!/usr/bin/env python3
"""Build a reproducible, matched TIZEN.ER widget and TIZEN-EPG server ZIP."""

import argparse
import hashlib
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

import build_wgt

ROOT = Path(__file__).resolve().parents[1]
SERVER_FILES = (
    "docker-compose.yml",
    "compose.tubehaus.yml",
    "epg_server.py",
    "tubehaus.py",
    "check_tubehaus.py",
    "watch_yatse.py",
    "YATSE.md",
    "TUBEHAUS.md",
    "iptv-art/nova.m3u",
) + build_wgt.IPTV_ART


def build(output_dir, *, ticker=False):
    # A fixed allowlist keeps runtime state, .env, credentials, and caches out.
    with tempfile.TemporaryDirectory(prefix="tizener-widget-") as temp:
        widget = build_wgt.build(Path(temp), ticker=ticker)
        files = {f"app/{widget.name}": widget.read_bytes(),
                 "app/WIDGET.txt": (widget.name + "\n").encode("ascii"),
                 "app/BUILD.md": (ROOT / "TIZEN.ER" / "BUILD.md").read_bytes(),
                 "app/pair_tubehaus.py": (ROOT / "tools" / "pair_tubehaus.py").read_bytes(),
                 "README.md": (ROOT / "packages" / "RELEASE-README.md").read_bytes()}
        for name in SERVER_FILES:
            files[f"TIZEN-EPG/{name}"] = (ROOT / "TIZEN-EPG" / name).read_bytes()
        files.update({f"TIZEN-EPG/{name}": data for name, data in build_wgt.station_art_files().items()})
        for name in ("Dockerfile", "bridge.py", "check.py"):
            files[f"ZMRD-TV/{name}"] = (ROOT / "ZMRD-TV" / name).read_bytes()

    sums = "".join(f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in sorted(files.items()))
    digest = hashlib.sha256(sums.encode("utf-8")).hexdigest()[:12]
    app_name = widget.name.removesuffix("-unsigned.wgt")
    output_dir.mkdir(parents=True, exist_ok=True)
    output = output_dir / f"{app_name}-server-{digest}.zip"
    files["SHA256SUMS.txt"] = sums.encode("utf-8")

    with ZipFile(output, "w") as archive:
        for name, data in sorted(files.items()):
            info = ZipInfo(name)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, required=True, help="destination for the ZIP")
    parser.add_argument("--ticker", action="store_true", help="bundle the experimental Samsung ticker widget")
    args = parser.parse_args()
    print(build(args.out_dir, ticker=args.ticker))
