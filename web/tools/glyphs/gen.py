#!/usr/bin/env python3
"""
MapLibre 字形（glyph PBF）生成：思源黑体 Noto Sans SC（OFL 1.1）→ 500 字重 → 常用字子集 → SDF → {fontstack}/{start}-{end}.pbf。

为什么自己生成：点位文字标签（MapLibre symbol 层的 text-field）需要 glyphs 服务；产品要私有化部署、终端离线，
不能访问外网字体服务，所以把字形随后台静态资源一起发布，终端 MapLibre Native 读同一份文件。

依赖：Python 3.10+、fonttools（与 @zhijing/fonts 的子集脚本相同，不需要 freetype / numpy）。
用法：在 web/ 下 `pnpm --filter @zhijing/glyphs-tool glyphs`，或 `python3 tools/glyphs/gen.py`。
输入：packages/fonts/.cache/NotoSansSC[wght].ttf（由 `pnpm --filter @zhijing/fonts subset` 下载并校验 sha256），
     字符集 packages/fonts/files/charset.txt（与网页中文子集同一份，4225 字）。
输出：packages/fonts/glyphs/Noto Sans SC Medium/*.pbf（需提交）与 glyphs/manifest.json。输出是确定的。

SDF 参数与 MapLibre 约定一致：字号 24、边框 3、半径 8、阈值 0.25（边缘值 191）。
栅格化用非零环绕规则、每像素 4×4 超采样得覆盖率，再按 tiny-sdf 的方法做两遍欧氏距离变换（Felzenszwalb）。
"""

from __future__ import annotations

import hashlib
import json
import math
import sys
from pathlib import Path

from fontTools.pens.basePen import BasePen
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

WEB = Path(__file__).resolve().parents[2]
FONTS = WEB / "packages" / "fonts"
SOURCE = FONTS / ".cache" / "NotoSansSC[wght].ttf"
SOURCE_SHA256 = "a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da"
CHARSET = FONTS / "files" / "charset.txt"
OUT = FONTS / "glyphs"
FONTSTACK = "Noto Sans SC Medium"
WEIGHT = 500

SIZE = 24  # MapLibre 的 ONE_EM
BUFFER = 3  # MapLibre 固定按 3 像素边框取字形
RADIUS = 8
CUTOFF = 0.25
SS = 4  # 每像素超采样 SS×SS
CURVE_STEPS = 8
INF = 1e20


class FlattenPen(BasePen):
    """把轮廓压平成折线（像素坐标，y 向下），曲线按固定步数细分。"""

    def __init__(self, glyphset, scale: float):
        super().__init__(glyphset)
        self.scale = scale
        self.contours: list[list[tuple[float, float]]] = []
        self.cur: list[tuple[float, float]] = []

    def _p(self, pt):
        return (pt[0] * self.scale, -pt[1] * self.scale)

    def _moveTo(self, pt):
        self.cur = [self._p(pt)]

    def _lineTo(self, pt):
        self.cur.append(self._p(pt))

    def _curveToOne(self, p1, p2, p3):
        p0 = self._getCurrentPoint()
        for i in range(1, CURVE_STEPS + 1):
            t = i / CURVE_STEPS
            mt = 1 - t
            x = mt**3 * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t**3 * p3[0]
            y = mt**3 * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t**3 * p3[1]
            self.cur.append(self._p((x, y)))

    def _qCurveToOne(self, p1, p2):
        p0 = self._getCurrentPoint()
        for i in range(1, CURVE_STEPS + 1):
            t = i / CURVE_STEPS
            mt = 1 - t
            x = mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0]
            y = mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1]
            self.cur.append(self._p((x, y)))

    def _closePath(self):
        if len(self.cur) > 1:
            self.contours.append(self.cur)
        self.cur = []

    _endPath = _closePath


def coverage(contours, x0: int, y0: int, w: int, h: int) -> list[float]:
    """非零环绕规则下每个像素的覆盖率（0–1），网格原点在像素坐标 (x0, y0)。"""
    edges = []
    for c in contours:
        n = len(c)
        for i in range(n):
            ax, ay = c[i]
            bx, by = c[(i + 1) % n]
            if ay == by:
                continue
            edges.append((ax, ay, bx, by, 1 if by > ay else -1))
    out = [0.0] * (w * h)
    step = 1.0 / SS
    for row in range(h):
        counts = [0] * w
        for sub in range(SS):
            sy = y0 + row + (sub + 0.5) * step
            xs = []
            for ax, ay, bx, by, d in edges:
                if (ay <= sy < by) or (by <= sy < ay):
                    xs.append((ax + (sy - ay) * (bx - ax) / (by - ay), d))
            if not xs:
                continue
            xs.sort()
            wind = 0
            for k in range(len(xs) - 1):
                wind += xs[k][1]
                if wind == 0:
                    continue
                left, right = xs[k][0], xs[k + 1][0]
                # 统计 [left, right) 内的水平采样点
                first = math.ceil((left - x0) * SS - 0.5)
                last = math.ceil((right - x0) * SS - 0.5) - 1
                for s in range(max(first, 0), min(last, w * SS - 1) + 1):
                    counts[s // SS] += 1
        base = row * w
        for col in range(w):
            out[base + col] = counts[col] / (SS * SS)
    return out


def edt1d(f: list[float], n: int) -> list[float]:
    """一维平方距离变换（Felzenszwalb & Huttenlocher）。"""
    d = [0.0] * n
    v = [0] * n
    z = [0.0] * (n + 1)
    k = 0
    z[0] = -INF
    z[1] = INF
    for q in range(1, n):
        s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])
        while s <= z[k]:
            k -= 1
            s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])
        k += 1
        v[k] = q
        z[k] = s
        z[k + 1] = INF
    k = 0
    for q in range(n):
        while z[k + 1] < q:
            k += 1
        d[q] = (q - v[k]) ** 2 + f[v[k]]
    return d


def edt(grid: list[float], w: int, h: int) -> None:
    for x in range(w):
        col = edt1d([grid[y * w + x] for y in range(h)], h)
        for y in range(h):
            grid[y * w + x] = col[y]
    for y in range(h):
        grid[y * w : (y + 1) * w] = edt1d(grid[y * w : (y + 1) * w], w)


def sdf(alpha: list[float], w: int, h: int) -> bytes:
    outer = [INF] * (w * h)
    inner = [0.0] * (w * h)
    for i, a in enumerate(alpha):
        if a <= 0:
            continue
        if a >= 1:
            outer[i] = 0.0
            inner[i] = INF
        else:
            d = 0.5 - a
            outer[i] = d * d if d > 0 else 0.0
            inner[i] = d * d if d < 0 else 0.0
    edt(outer, w, h)
    edt(inner, w, h)
    out = bytearray(w * h)
    for i in range(w * h):
        d = math.sqrt(outer[i]) - math.sqrt(inner[i])
        out[i] = max(0, min(255, round(255 - 255 * (d / RADIUS + CUTOFF))))
    return bytes(out)


# ───────────── protobuf（glyphs.proto，手写编码，只用到 varint / length-delimited）─────────────


def varint(n: int) -> bytes:
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def zigzag(n: int) -> int:
    return (n << 1) ^ (n >> 31)


def field_varint(no: int, n: int) -> bytes:
    return varint(no << 3) + varint(n)


def field_bytes(no: int, data: bytes) -> bytes:
    return varint((no << 3) | 2) + varint(len(data)) + data


def encode_glyph(g: dict) -> bytes:
    out = field_varint(1, g["id"])
    if g["bitmap"]:
        out += field_bytes(2, g["bitmap"])
    out += field_varint(3, g["width"]) + field_varint(4, g["height"])
    out += field_varint(5, zigzag(g["left"])) + field_varint(6, zigzag(g["top"]))
    out += field_varint(7, g["advance"])
    return out


def encode_range(start: int, glyphs: list[dict]) -> bytes:
    stack = field_bytes(1, FONTSTACK.encode()) + field_bytes(2, f"{start}-{start + 255}".encode())
    for g in glyphs:
        stack += field_bytes(3, encode_glyph(g))
    return field_bytes(1, stack)


def main() -> None:
    if not SOURCE.exists():
        sys.exit(f"缺少 {SOURCE}：先在 web/ 下执行 pnpm --filter @zhijing/fonts subset（会下载并校验源字体）")
    if hashlib.sha256(SOURCE.read_bytes()).hexdigest() != SOURCE_SHA256:
        sys.exit("源字体 sha256 不符")
    font = instancer.instantiateVariableFont(TTFont(SOURCE), {"wght": WEIGHT})
    scale = SIZE / font["head"].unitsPerEm
    ascender = font["hhea"].ascent * scale
    cmap = font.getBestCmap()
    glyphset = font.getGlyphSet()
    hmtx = font["hmtx"]
    chars = sorted({ord(c) for c in CHARSET.read_text(encoding="utf-8") if c not in "\n\r"} | set(range(0x20, 0x7F)))
    ranges: dict[int, list[dict]] = {}
    missing = []
    for cp in chars:
        name = cmap.get(cp)
        if name is None:
            missing.append(cp)
            continue
        pen = FlattenPen(glyphset, scale)
        glyphset[name].draw(pen)
        advance = round(hmtx[name][0] * scale)
        g = {"id": cp, "bitmap": b"", "width": 0, "height": 0, "left": 0, "top": 0, "advance": advance}
        pts = [p for c in pen.contours for p in c]
        if pts:
            xmin = math.floor(min(p[0] for p in pts))
            xmax = math.ceil(max(p[0] for p in pts))
            ymin = math.floor(min(p[1] for p in pts))  # 像素坐标 y 向下：ymin 是字形顶部
            ymax = math.ceil(max(p[1] for p in pts))
            w, h = xmax - xmin, ymax - ymin
            gw, gh = w + 2 * BUFFER, h + 2 * BUFFER
            alpha = coverage(pen.contours, xmin - BUFFER, ymin - BUFFER, gw, gh)
            g.update(
                bitmap=sdf(alpha, gw, gh),
                width=w,
                height=h,
                left=xmin,
                # MapLibre 约定：top = 字形顶部相对基线的高度 − 字体升部（与 fontnik 一致）
                top=-ymin - round(ascender),
            )
        ranges.setdefault(cp // 256 * 256, []).append(g)
    target = OUT / FONTSTACK
    target.mkdir(parents=True, exist_ok=True)
    for old in target.glob("*.pbf"):
        old.unlink()
    total = 0
    for start, glyphs in sorted(ranges.items()):
        data = encode_range(start, glyphs)
        (target / f"{start}-{start + 255}.pbf").write_bytes(data)
        total += len(data)
    manifest = {
        "fontstack": FONTSTACK,
        "source": "Noto Sans SC (google/fonts@2894aab) wght=500",
        "license": "SIL OFL 1.1, packages/fonts/licenses/OFL-NotoSansSC.txt",
        "glyphs": sum(len(v) for v in ranges.values()),
        "ranges": [f"{s}-{s + 255}" for s in sorted(ranges)],
        "bytes": total,
        "missing": [f"U+{cp:04X}" for cp in missing],
        "sdf": {"size": SIZE, "buffer": BUFFER, "radius": RADIUS, "cutoff": CUTOFF},
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{manifest['glyphs']} 个字形，{len(ranges)} 个区段，共 {total / 1024 / 1024:.1f} MB；缺字 {len(missing)}")


if __name__ == "__main__":
    main()
