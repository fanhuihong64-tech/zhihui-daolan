# @zhijing/icons · 品牌标「径印」与图标资产

一方朱砂印，印面上一条小径拾级而上，止于一个圆点：路径止于目的地（"您在这里"）。48 × 48 网格，线宽 5，纯几何，没有渐变、描边、投影。

| 用法                   | 写法                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------- |
| 侧栏（展开）           | `<Logo variant="inline" className="h-6 w-auto" />`：印 + 一行「知径」                 |
| 侧栏（图标栏）、小尺寸 | `<LogoMark className="size-8" />`，最小 16px                                          |
| 登录页、对外页面       | `<Logo variant="lockup" className="h-12 w-auto" />`：印 + 知径 / Zhijing，最小宽 96px |
| 单色场景               | `tone="mono"`：墨色印面                                                               |

组件颜色全部取 token 变量（`--zj-brand-seal`、`--zj-brand-on-seal`、`--zj-text-primary`、`--zj-text-muted`），浅深主题自动跟随。

规范：安全区 ≥ 图形标高度的 1/4；不加渐变、描边、投影，不拉伸，不改字距；朱砂印面不改色（单色场景用纯墨版）。

## 文件

- `src/paths.ts`：几何与转曲字标的唯一来源（字标：思源黑体 Medium「知径」、Geist Medium「Zhijing」）
- `brand/`：静态 SVG（`mark`、`mark-mono`、`lockup-{light,dark,mono}`、`inline-light`、`appicon-adaptive` 108 画布）
- 生成（在 `web/` 下 `pnpm gen`，CI 检查漂移）：`brand/*.svg`、`apps/admin/public/favicon.svg` 与 `manifest.webmanifest`
- 安卓品牌资源（`android/app/src/main/res/` 下的自适应图标、启动页图标与主题）**不由本包生成**：换标后是手工维护的设计稿（来源 `ref/logo-a2.png` 母版），改图标请直接改安卓资源
- PNG（favicon 32、apple-touch 180、PWA 192 / 512 / maskable 512）：`scripts/export-png.sh`，需要 `rsvg-convert`，改几何或颜色后手动跑一次并提交
