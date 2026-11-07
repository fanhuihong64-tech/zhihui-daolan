#!/usr/bin/env python3
"""
字体子集化：Noto Sans SC（思源黑体，OFL）→ 常用汉字子集 woff2；Geist / Geist Mono（OFL）原样复制。

依赖：Python 3.10+、fonttools、brotli（pip install fonttools brotli）。
用法：在 web/ 下 `pnpm --filter @zhijing/fonts subset`，或直接 `python3 scripts/subset.py`。
源文件下载到 .cache/（不入库），按固定版本与 sha256 校验；产物写到 files/，需提交。

字符集 = ASCII + GB2312 符号区的标点、序号、全角字符与拼音字母
      + GB2312 一级汉字 3755 字 + 常用中文标点 + scripts/extra-chars.txt。
子集外的字回退到系统字体（HarmonyOS Sans SC / PingFang SC / 微软雅黑），见 tokens 的字体栈。

为什么不对 HarmonyOS Sans 子集化：其许可协议第 2 条禁止对字体做任何修改（子集化即修改），
只允许原样分发，见 web/packages/fonts/README.md。
"""

from __future__ import annotations

import hashlib
import shutil
import sys
import urllib.request
import zipfile
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / ".cache"
FILES = ROOT / "files"

NOTO = {
    # google/fonts 固定提交（该文件最后一次变更），可复现
    "url": "https://raw.githubusercontent.com/google/fonts/2894aab31764f10f29c421bdfd2340d3b382d384/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf",
    "file": "NotoSansSC[wght].ttf",
    "sha256": "a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da",
}
GEIST = {
    "url": "https://github.com/vercel/geist-font/releases/download/v1.9.2/geist-font-v1.9.2.zip",
    "file": "geist-font-v1.9.2.zip",
    "sha256": "15f066d58dcb99fb10014a49913009fdaf41e464cfb8851a44b44e593c95d3d8",
    "members": {
        "geist-font/Geist/webfonts/Geist[wght].woff2": "geist-variable.woff2",
        "geist-font/GeistMono/webfonts/GeistMono[wght].woff2": "geist-mono-variable.woff2",
    },
}
WEIGHTS = (400, 500)


def fetch(spec: dict) -> Path:
    CACHE.mkdir(exist_ok=True)
    path = CACHE / spec["file"]
    if not path.exists():
        print(f"下载 {spec['url']}")
        with urllib.request.urlopen(spec["url"], timeout=120) as resp, open(path, "wb") as out:
            shutil.copyfileobj(resp, out)
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != spec["sha256"]:
        path.unlink()
        sys.exit(f"✗ {spec['file']} sha256 不符（{digest}），已删除，请检查来源")
    return path


def gb2312_range(hi: range, lo: range) -> set[str]:
    chars: set[str] = set()
    for h in hi:
        for l in lo:
            try:
                chars.add(bytes([h, l]).decode("gb2312"))
            except UnicodeDecodeError:
                pass
    return chars


def charset() -> list[str]:
    chars: set[str] = {chr(c) for c in range(0x20, 0x7F)}
    # GB2312 符号区只取：A1 标点与常用符号、A2 序号（①⑴ⅰ）、A3 全角字符、A8 拼音字母；
    # 不取日文假名、希腊/俄文字母、制表符（后台与终端用不到，省体积）
    for row in (0xA1, 0xA2, 0xA3, 0xA8):
        chars |= gb2312_range(range(row, row + 1), range(0xA1, 0xFF))
    level1 = gb2312_range(range(0xB0, 0xD8), range(0xA1, 0xFF))  # 一级汉字
    assert len(level1) == 3755, len(level1)
    chars |= level1
    chars |= set("，。、；：？！“”‘’（）《》〈〉【】「」『』〔〕…—～·￥％＋－×÷＝＜＞°℃№→←↑↓")
    chars |= {chr(c) for c in range(0x3000, 0x3020)}  # CJK 标点
    extra = ROOT / "scripts" / "extra-chars.txt"
    for line in extra.read_text(encoding="utf-8").splitlines():
        if not line.lstrip().startswith("#"):
            chars |= {c for c in line if not c.isspace()}
    return sorted(chars)


def subset_noto(src: Path, text: str) -> None:
    for weight in WEIGHTS:
        font = TTFont(src, recalcTimestamp=False)
        font = instancer.instantiateVariableFont(font, {"wght": weight}, updateFontNames=True)
        opts = subset.Options()
        opts.flavor = "woff2"
        opts.layout_features = ["*"]
        opts.name_IDs = ["*"]
        opts.name_languages = ["*"]
        opts.notdef_outline = True
        opts.hinting = False  # 屏幕高分屏下无须 hinting，省体积
        sub = subset.Subsetter(opts)
        sub.populate(text=text)
        sub.subset(font)
        out = FILES / f"zj-noto-sans-sc-{weight}.woff2"
        font.flavor = "woff2"
        font.save(out)
        print(f"✓ {out.relative_to(ROOT)}（{out.stat().st_size // 1024} KB）")


def copy_geist(zip_path: Path) -> None:
    with zipfile.ZipFile(zip_path) as z:
        for member, target in GEIST["members"].items():
            out = FILES / target
            out.write_bytes(z.read(member))
            print(f"✓ {out.relative_to(ROOT)}（原样复制，{out.stat().st_size // 1024} KB）")
        (ROOT / "licenses" / "OFL-Geist.txt").write_bytes(z.read("geist-font/OFL.txt"))


def main() -> None:
    FILES.mkdir(exist_ok=True)
    chars = charset()
    (FILES / "charset.txt").write_text("".join(chars) + "\n", encoding="utf-8")
    print(f"字符集 {len(chars)} 个 → files/charset.txt")
    subset_noto(fetch(NOTO), "".join(chars))
    copy_geist(fetch(GEIST))


if __name__ == "__main__":
    main()
