# @zhijing/glyphs-tool · 字形生成

`pnpm glyphs` 运行 `gen.py`：把思源黑体 500 子集转成 MapLibre 需要的 glyph PBF，产物写进 `web/packages/fonts/glyphs/`（入库，后台 `/glyphs/` 静态发布，终端读同一份）。需要 Python 3 与 fonttools。
