# @zhijing/tokens · 墨白 MONO 设计 token

唯一源文件 [`tokens.source.json`](tokens.source.json)，三层：

| 层                 | 内容                                                                                                                                                                                                                                                  | 规则                            |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `primitive` 原始值 | 暖灰阶、朱砂，以及矿物颜料色阶：石青 azurite、天青 sky、黛蓝 dai、藤黄 gamboge、赭石 ochre、石绿 malachite、胭脂 rouge、暖纸 paper；间距、圆角、字号、行高、字重、断点、触控目标、层级、动效                                                          | 只放字面值，不出现引用          |
| `semantic` 语义    | `surface.*` `text.*` `line.*` `accent.*`（含石青 `accent.secondary`）`status.*`（成功石绿 / 警告藤黄 / 危险胭脂 / 信息石青）`map.*` `dataviz.1–8` `tag.*` `brand.*` `focus.ring`（浅/深两套，key 必须完全一致）；阴影（深色为空）；圆角角色；字号角色 | 只引用 `primitive.*`            |
| `component` 组件   | `button.*` `input` `card` `nav` `popover` `badge.*` `link` `chart.series.1–8` `mapMarker.*` `tagChip.*`                                                                                                                                               | 只引用 `semantic.*`，不允许裸值 |

换主题、将来换客户品牌（只作用于终端与客户门户）只改语义层映射，组件不动。分层规则、对比度、暖灰、禁用色相、字重、时长上限都由 `test/` 强制。

## 生成物（`pnpm gen`，需提交，CI 检查漂移）

| 文件                                                                  | 用途                                                                                                                                                                 |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `generated/tokens.css`                                                | CSS 变量：`:root` 浅色 + `[data-theme="dark"]` + 不写属性时跟随 `prefers-color-scheme`；`prefers-reduced-motion` 或 `data-motion="reduce"` 时位移/缩放归零、时长缩短 |
| `generated/tailwind.css`                                              | Tailwind 4 `@theme inline` 映射（admin 用）。先 `--*: initial` 清空默认主题，`bg-red-500`、`p-5`、`rounded-xl`、`font-bold` 都不会生成                               |
| `src/generated/tokens.ts`                                             | TS 常量与类型（`color`、`cssVar`、`motion`、`SemanticColor`…），从包入口导出                                                                                         |
| `generated/tokens.json`                                               | 三层完整解析结果，给渲染层、设计工具和外部脚本                                                                                                                       |
| `generated/CONTRAST.md`                                               | 对比度报告，色值一改在 diff 里就能看到影响                                                                                                                           |
| `android/core/src/main/kotlin/com/zhijing/core/generated/ZjTokens.kt` | Compose 风格常量（`ZjTokens.Light` / `Dark`、`Space`、`Typography`、`Motion`…）                                                                                      |

## 用法

```css
/* admin 入口 CSS */
@import "tailwindcss";
@import "@zhijing/tokens/tokens.css";
@import "@zhijing/tokens/tailwind.css";
@import "@zhijing/fonts/fonts.css";
```

```tsx
<div className="bg-surface-card text-text-primary rounded-card p-4 shadow-sm">…</div>
<button className="bg-accent-fill text-accent-on-fill rounded-control">发布</button>
```

Tailwind 类名与语义 token 一一对应（`--color-text-primary` → `text-text-primary`），故意不起别名，方便检索与审查。
层级用变量写法 `z-(--zj-z-modal)`。主题切换：`applyTheme('dark' | 'light' | 'system', document.documentElement)`。

## 改色值

1. 改 `tokens.source.json`（新增语义色时同时在 `scripts/lib/contrast.ts` 的清单里登记它的用途与门槛）。
2. 在 `web/` 下 `pnpm gen`：对比度不达标会直接失败并写出 `generated/CONTRAST.md`。
3. `pnpm --filter @zhijing/tokens test`，提交源文件与全部生成物。

决策与取舍见 [ADR-004](../../../docs/adr/ADR-004-墨白设计系统与token三层.md)。

## 品牌色怎么用（2026-11，logo「径印」+ 主题 A）

框架保持墨白，颜色留给内容：

| 色                                       | 用于                                                         | 不用于                                  |
| ---------------------------------------- | ------------------------------------------------------------ | --------------------------------------- |
| 朱砂                                     | 发布按钮、当前选中、"您在这里"、品牌印面、一屏唯一的关键数字 | 错误/危险、大面积底、正文、普通图表系列 |
| 石青 `accent.secondary` / `status.info`  | 文字链接、地图选中点位与路线、信息提示、图表第一系列         | 主按钮、整块底色                        |
| 藤黄 `status.warning`                    | 警告、草稿/待发布、地图高亮光圈 `map.highlight`              | 浅底上直接当文字（文字用 gamboge.700）  |
| 石绿 `status.success`                    | 成功状态、数据色                                             | 主色                                    |
| 胭脂 `status.danger`                     | 危险、错误（与朱砂色相拉开 ≥18°，由测试保证）                | —                                       |
| 黛蓝 / 暖纸 `brand.night*` `brand.paper` | 安卓终端深色底、启动页                                       | 后台框架                                |

- 数据色 `dataviz.1–8` 按顺序取用；浅色 2（藤黄）、5（天青）对白卡不到 3:1，只做带标签的面积填充。
- 标签 `tag.<色>.{dot,text,bg}`：底是色点 10%（浅）/ 16%（深），字是同色加深（浅）或提亮（深）。
- 所有状态都带图标或文字，不只靠颜色区分。
