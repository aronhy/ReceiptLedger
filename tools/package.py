#!/usr/bin/env python3
"""仅打包源码、三条签名指令与说明，不扫描用户目录。"""

import argparse
import json
import shutil
import zipfile
from pathlib import Path

if __package__:
    from .build_shortcuts import MENU_NAME, PHOTO_NAME, DIRECT_NAME
else:
    from build_shortcuts import MENU_NAME, PHOTO_NAME, DIRECT_NAME

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--site", action="store_true", help="同时更新 GitHub Pages 的同域下载文件")
args = parser.parse_args()

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "dist"
NAME = MENU_NAME
OUT.mkdir(exist_ok=True)
source = (ROOT / (NAME + ".js")).read_text(encoding="utf-8")
header, body = source.split("// icon-color: light-green; icon-glyph: wallet;\n", 1)
if header.count("\n") != 2 or not body.strip():
    raise ValueError("请检查脚本头和正文")
doc = {
    "name": NAME,
    "icon": {"color": "light-green", "glyph": "wallet"},
    "always_run_in_app": False,
    "share_sheet_inputs": [],
    "script": body,
}
script = OUT / (NAME + ".scriptable")
script.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(script.name)
archive = OUT / (NAME + "-iPhone.zip")
with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as bundle:
    for file in [script, ROOT / "shortcuts" / (MENU_NAME + ".shortcut"),
                 ROOT / "shortcuts" / (DIRECT_NAME + ".shortcut"),
                 ROOT / "shortcuts" / (PHOTO_NAME + ".shortcut"), ROOT / "README.md", ROOT / "LICENSE"]:
        bundle.write(file, file.name)
print(archive.name)

if args.site:
    for path in [script, archive, ROOT / "shortcuts" / (MENU_NAME + ".shortcut")]:
        shutil.copyfile(path, ROOT / "docs" / path.name)
