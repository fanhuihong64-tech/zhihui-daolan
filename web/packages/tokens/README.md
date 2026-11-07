# @zhijing/tokens · 墨白 MONO 设计 token

唯一源文件 [`tokens.source.json`](tokens.source.json)，三层：

| 层                 | 内容                                                                                                                                  | 规则                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `primitive` 原始值 | 暖灰阶、朱砂、成功/警告/危险色阶；间距、圆角、字号、行高、字重、断点、触控目标、层级、动效                                            | 只放字面值，不出现引用          |
| `semantic` 语义    | `surface.*` `text.*` `line.*` `accent.*` `status.*` `focus.ring`（浅/深两套，key 必须完全一致）；阴影（深色为空）；圆角角色；字号角色 | 只引用 `primitive.*`            |
| `component` 组件   | `button.primary.bg` 等少量示例                                                                                                        | 只引用 `semantic.*`，不允许裸值 |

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
