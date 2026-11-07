# @zhijing/motion · 墨白动效预设

Motion 14 的 `transition` / `variants` 对象（`motion` 是 peerDependency，本包运行时不引入它）。数值全部来自 `@zhijing/tokens`，和 CSS 变量同源。

| 场景                | 预设                                                                                | 曲线 / 时长                  |
| ------------------- | ----------------------------------------------------------------------------------- | ---------------------------- |
| 悬停、按压          | `transition.hover` / `transition.press`、`press`（缩放 0.98）、`pressLarge`（0.97） | ease-out，160 / 120ms        |
| 菜单、下拉、Popover | `menu`（从上方滑出 6px）、`menuAbove`、`menuFrom(side)`                             | ease-out，200ms              |
| 进场、对话框、Toast | `rise`（上移 8px）、`dialog`、`toast`（上移 12px）、`fade`                          | ease-out，320ms              |
| 列表编排            | `listItem` + `custom={index}`：间隔 40ms，第 6 项起不再递增                         | ease-out，320ms              |
| 抽屉 / 属性面板     | `sheetRight`（PC、平板）、`sheetBottom`（手机）、`sheetFrom(side)`                  | 弹簧 `spring.panel`          |
| 拖拽释放            | `spring.drag`                                                                       | 弹簧 380 / 34，阻尼比约 0.87 |
| 共享元素、layout    | `layout`（= `spring.shared`）                                                       | 弹簧 380 / 36                |

- 简单 UI 一律用同一条 `cubic-bezier(0.22, 1, 0.36, 1)` 的 tween，没有过冲；弹簧只给拖拽、面板、共享元素，阻尼比 ≥0.85（过冲 <1%）。全部时长 ≤350ms。
- 减弱动效：`presets(true)` 去掉全部位移、缩放、旋转与编排延迟，只剩 160ms 淡入淡出；自定义 variants 用 `reduceVariants()` 降级。
- 只动 `transform` 与 `opacity`，不动宽高与位置；CSS 侧同样不写 `transition: all`。

```tsx
import { MotionConfig, motion, useReducedMotion } from 'motion/react'
import { motionConfig, presets } from '@zhijing/motion'

<MotionConfig {...motionConfig}>…</MotionConfig>   // 跟随系统"减弱动效"

const p = presets(useReducedMotion() || settings.reduceMotion)
<motion.section variants={p.rise} initial="hidden" animate="visible" exit="exit" />
{rows.map((row, i) => <motion.li key={row.id} variants={p.listItem} custom={i} initial="hidden" animate="visible" />)}
<motion.button {...p.press}>保存</motion.button>
<motion.div layoutId={`project-${id}`} transition={p.layout} />
```
