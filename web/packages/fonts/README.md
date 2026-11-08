# @zhijing/fonts · 知径字体

```css
@import "@zhijing/tokens/tokens.css";
@import "@zhijing/fonts/fonts.css";
```

| 字体                        | 用途                         | 文件                                                   | 许可                                       | 来源                                                                                                                                                 |
| --------------------------- | ---------------------------- | ------------------------------------------------------ | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Geist（可变，400–500）      | 西文与数字                   | `files/geist-variable.woff2`（67 KB，原样）            | SIL OFL 1.1，`licenses/OFL-Geist.txt`      | [vercel/geist-font v1.9.2](https://github.com/vercel/geist-font/releases/tag/v1.9.2)                                                                 |
| Geist Mono（可变，400–500） | 设备码、版本号、IP、数字表格 | `files/geist-mono-variable.woff2`（69 KB，原样）       | 同上                                       | 同上                                                                                                                                                 |
| ZJ Noto Sans SC 400 / 500   | 中文                         | `files/zj-noto-sans-sc-{400,500}.woff2`（各约 640 KB） | SIL OFL 1.1，`licenses/OFL-NotoSansSC.txt` | 思源黑体 Noto Sans SC 可变字体，[google/fonts@2894aab](https://github.com/google/fonts/tree/2894aab31764f10f29c421bdfd2340d3b382d384/ofl/notosanssc) |

- 全部 `font-display: swap`；`html` 上设 `font-variant-numeric: tabular-nums`（数字等宽对齐）和 `font-synthesis-weight: none`（只有 400 / 500，不让浏览器伪造粗体）。
- 字体栈在 `@zhijing/tokens`：Geist 在前，西文与数字走 Geist；中文落到子集；子集外的字回退到系统字体（HarmonyOS Sans SC → PingFang SC → 微软雅黑）。
- 中文子集用 `unicode-range` 限定，纯西文页面不会下载它。

## 子集字符集

ASCII + GB2312 符号区的标点、序号（①⑴ⅰ）、全角字符与拼音字母 + **GB2312 一级汉字 3755 字** + 常用中文标点 + [`scripts/extra-chars.txt`](scripts/extra-chars.txt)（产品名、行业用字、常见地名人名用字、品牌色名、终端网页预览的日文界面用字），共 4436 字，清单见 `files/charset.txt`。
遇到缺字（会以系统字体显示，字形略有差异），把字加进 `extra-chars.txt` 后重新生成。

## 重新生成 / 获取全量字体

```bash
pip install fonttools brotli        # Python 3.10+
pnpm --filter @zhijing/fonts subset # 在 web/ 下执行
```

脚本按固定版本下载源字体到 `.cache/`（不入库）并校验 sha256，然后：思源黑体可变字体先实例化为 400 与 500 两个静态字重，再按字符集子集化为 woff2；Geist 两个可变 woff2 原样复制并更新许可证。输出是确定的（同样的输入得到逐字节相同的文件）。
全量字体（约 17 MB 的思源黑体可变字体、Geist 全部字重）就是 `.cache/` 里下载的文件，链接见上表；仓库只放子集产物。

## 为什么不是 HarmonyOS Sans SC

计划原定中文用 HarmonyOS Sans SC。它可以免费商用、可以嵌入，但《HarmonyOS Sans Fonts License Agreement》第 2 条写明只授权分发**未经修改**的副本，且"不得对 HarmonyOS Sans 字体或其任何单个组件进行任何修改"（[协议原文](https://github.com/openharmony/global_system_resources/blob/master/LICENSE_Fonts)）。子集化和转 woff2 都属于修改，所以不能像这里这样做成几百 KB 的子集；原样嵌入则每个字重都是数 MB 的完整中文字体，不适合网页。
因此网页与终端统一用思源黑体子集（OFL 明确允许子集化），保证各端字形一致；HarmonyOS Sans SC 只作为系统字体出现在回退栈里（华为设备上子集外的字会用到它）。
若终端（M1）决定改用 HarmonyOS Sans，只能原样内置完整字体文件，并按协议第 1、4 条在软件中显著声明并保留版权与协议文本。

## 地图字形（MapLibre glyph PBF）

点位文字标签用 MapLibre symbol 层的 `text-field`，需要按 Unicode 区段（每 256 个码位一个文件）取的 SDF 字形。
为私有化部署与终端离线，字形自己生成并入库，不访问任何外网字体服务：

| 字体栈                | 文件                                                                            | 来源与许可                                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `Noto Sans SC Medium` | `glyphs/Noto Sans SC Medium/{start}-{end}.pbf`（95 个区段，4436 字，约 3.6 MB） | 思源黑体可变字体实例化为 500 字重，字符集与网页中文子集同一份（`files/charset.txt`）；SIL OFL 1.1，`licenses/OFL-NotoSansSC.txt` |

- 生成：`python3 tools/glyphs/gen.py`（在 `web/` 下；先跑 `pnpm --filter @zhijing/fonts subset` 下载并校验源字体）。只依赖 fonttools，栅格化与 SDF（字号 24、边框 3、半径 8、阈值 0.25）都在脚本里，输出确定。清单见 `glyphs/manifest.json`。
- 发布：后台构建时整目录拷进产物的 `/glyphs/`，开发与预览由 Vite 中间件直接读这里；样式 `glyphs` 写 `/glyphs/{fontstack}/{range}.pbf`。终端 MapLibre Native 读同一份文件（M3 随内容包带上）。
- 只出一个字重：地图标签统一 500，省一半体积。子集外的字在地图上不显示（MapLibre 拿不到字形会跳过），遇到缺字把它加进 `scripts/extra-chars.txt`，重新子集化并重新生成字形。

## 日文与韩文

终端界面支持中、英、日、韩四种语言，后台的「终端预览」要按真机样子显示，所以子集额外收了平假名、片假名全集和预览文案里一级字之外的日文汉字（`extra-chars.txt` 末段，`unicode-range` 相应放宽到 `U+3000-30FF`）。
韩文（谚文）思源黑体简体版本身不带，没法从这份字体里子集出来；预览里的韩文回退到系统字体（Noto Sans KR / Apple SD Gothic Neo / Malgun Gothic，视机器而定），字形与真机可能略有差异。若以后要求后台韩文也逐像素一致，需要另引入 Noto Sans KR 子集。
