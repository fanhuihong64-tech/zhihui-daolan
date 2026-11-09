/**
 * @zhijing/motion：墨白动效预设，以 Motion 14 的 transition / variants 对象导出。
 *
 * 规则（数值全部来自 @zhijing/tokens，与 CSS 变量同源）：
 * - 简单 UI（悬停、按压、菜单、进场、布局变化）只用一条 ease-out 曲线 cubic-bezier(0.22, 1, 0.36, 1)，无过冲。
 * - 需要"手感"的地方（拖拽、面板、共享元素）才用弹簧，阻尼比 ≥0.85，过冲 <1%。
 * - 时长：按压/悬停 120–160ms · 菜单 200ms · 进场/布局 320ms，上限 350ms。
 * - 列表编排每项间隔 40ms，第 6 项之后不再递增。
 * - 减弱动效：位移与缩放全部去掉，只剩 160ms 的淡入淡出。
 *
 * 用法：
 *   <MotionConfig reducedMotion="user" transition={transition.enter}>
 *   const p = presets(useReducedMotion() || appSettingReduce)
 *   <motion.div variants={p.rise} initial="hidden" animate="visible" exit="exit" />
 *   <motion.li variants={p.listItem} custom={index} initial="hidden" animate="visible" />
 *   <motion.button {...p.press}>保存</motion.button>
 */
import { motion as tokens } from '@zhijing/tokens'
import type { TargetAndTransition, Transition, Variant, Variants } from 'motion'

const seconds = (ms: number) => ms / 1000

/** 全局唯一的缓动曲线（ease-out，无过冲） */
export const ease = [...tokens.easing.standard] as [number, number, number, number]

/** 时长档位（秒，Motion 使用秒） */
export const duration = {
  /** 统一三档：反馈 120 · 常规 200 · 进场与较大的变化 320 */
  fast: seconds(tokens.duration.fast),
  base: seconds(tokens.duration.base),
  slow: seconds(tokens.duration.slow),
  press: seconds(tokens.duration.press),
  hover: seconds(tokens.duration.hover),
  menu: seconds(tokens.duration.menu),
  exit: seconds(tokens.duration.exit),
  enter: seconds(tokens.duration.enter),
  layout: seconds(tokens.duration.layout),
  max: seconds(tokens.duration.max),
  reduced: seconds(tokens.duration.reduced),
} as const

/** 进场位移（px） */
export const distance = { ...tokens.distance } as const

/** 按压缩放 */
export const scale = { ...tokens.scale } as const

const tween = (d: number): Transition => ({ type: 'tween', duration: d, ease })

/** 简单 UI 的过渡：全部是同一条曲线的 tween，没有弹簧 */
export const transition = {
  press: tween(duration.press),
  hover: tween(duration.hover),
  menu: tween(duration.menu),
  exit: tween(duration.exit),
  enter: tween(duration.enter),
  layout: tween(duration.layout),
  /** 减弱动效时的淡入淡出 */
  fade: tween(duration.reduced),
} as const satisfies Record<string, Transition>

const base = tokens.spring

/** 弹簧：只用于拖拽、面板、共享元素过渡。stiffness 380 / damping 34 起调。 */
export const spring = {
  /** 拖拽释放、可拖拽的底部抽屉：保留一点点惯性（阻尼比约 0.87） */
  drag: { type: 'spring', stiffness: base.stiffness, damping: base.damping, mass: base.mass },
  /** 右侧属性面板 / 抽屉进出：更稳，基本无过冲（阻尼比约 0.97） */
  panel: { type: 'spring', stiffness: base.stiffness, damping: base.damping + 4, mass: base.mass },
  /** 共享元素与 layout 动画（列表项 → 详情面板连续展开） */
  shared: { type: 'spring', stiffness: base.stiffness, damping: base.damping + 2, mass: base.mass },
} as const satisfies Record<string, Transition>

/** 列表编排：第 i 项（从 0 起）的延迟（秒）；第 maxItems 项起不再递增 */
export function staggerDelay(index: number): number {
  const capped = Math.min(Math.max(0, Math.floor(index)), tokens.stagger.maxItems - 1)
  return seconds(capped * tokens.stagger.interval)
}

type Side = 'top' | 'bottom' | 'left' | 'right'

/** 从某一侧位移进入时的起点：top 表示从上方落下（y 为负） */
function offsetFrom(side: Side, px: number | string): TargetAndTransition {
  const neg = typeof px === 'number' ? -px : `-${px}`
  switch (side) {
    case 'top':
      return { y: neg }
    case 'bottom':
      return { y: px }
    case 'left':
      return { x: neg }
    case 'right':
      return { x: px }
  }
}

/** 淡入淡出 */
const fade: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: transition.enter },
  exit: { opacity: 0, transition: transition.exit },
}

/** 页面区块、卡片进场：淡入 + 上移 8px */
const rise: Variants = {
  hidden: { opacity: 0, y: distance.enter },
  visible: { opacity: 1, y: 0, transition: transition.enter },
  exit: { opacity: 0, transition: transition.exit },
}

/** 菜单、下拉、Popover、Tooltip：从触发器方向滑出 6px，缩放 0.98 → 1 */
export function menuFrom(side: Side = 'top'): Variants {
  return {
    hidden: { opacity: 0, scale: scale.press, ...offsetFrom(side, distance.enterSm) },
    visible: { opacity: 1, scale: 1, x: 0, y: 0, transition: transition.menu },
    exit: { opacity: 0, scale: scale.press, transition: transition.exit },
  }
}

/** 对话框：淡入 + 上移 8px + 缩放 0.98 → 1 */
const dialog: Variants = {
  hidden: { opacity: 0, y: distance.enter, scale: scale.press },
  visible: { opacity: 1, y: 0, scale: 1, transition: transition.enter },
  exit: { opacity: 0, scale: scale.press, transition: transition.exit },
}

/** 遮罩 */
const overlay: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: transition.menu },
  exit: { opacity: 0, transition: transition.exit },
}

/** 抽屉：PC/平板从右侧（属性面板），手机从底部（可拖拽）。用弹簧，有"手感"。 */
export function sheetFrom(side: Side = 'right'): Variants {
  return {
    hidden: offsetFrom(side, '100%'),
    visible: { x: 0, y: 0, transition: spring.panel },
    exit: { ...offsetFrom(side, '100%'), transition: transition.exit },
  }
}

/** Toast：从底部上移 12px 进入，淡出离开 */
const toast: Variants = {
  hidden: { opacity: 0, y: distance.enterLg },
  visible: { opacity: 1, y: 0, transition: transition.enter },
  exit: { opacity: 0, transition: transition.exit },
}

/** 列表容器：子项用 listItem 并传 custom={index} */
const list: Variants = {
  hidden: {},
  visible: {},
  exit: {},
}

/** 列表项：custom 传序号，间隔 40ms，最多编排 6 项 */
const listItem: Variants = {
  hidden: { opacity: 0, y: distance.enter },
  visible: (index: number = 0): TargetAndTransition => ({
    opacity: 1,
    y: 0,
    transition: { ...transition.enter, delay: staggerDelay(index) },
  }),
  exit: { opacity: 0, transition: transition.exit },
}

/** 可按压元素：<motion.button {...press}> */
export interface PressPreset {
  whileTap: TargetAndTransition
  transition: Transition
}

const press: PressPreset = { whileTap: { scale: scale.press }, transition: transition.press }
const pressLarge: PressPreset = { whileTap: { scale: scale.pressLg }, transition: transition.press }

/* ---------- 减弱动效 ---------- */

/** 会产生位移、缩放、旋转的属性：减弱动效时全部去掉 */
const MOTION_KEYS = new Set([
  'x',
  'y',
  'z',
  'scale',
  'scaleX',
  'scaleY',
  'rotate',
  'rotateX',
  'rotateY',
  'rotateZ',
  'skew',
  'skewX',
  'skewY',
  'translateX',
  'translateY',
  'translateZ',
])

function reduceTarget(target: TargetAndTransition): TargetAndTransition {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(target)) {
    if (MOTION_KEYS.has(key)) continue
    // 过渡统一换成短淡入淡出，同时去掉编排延迟
    out[key] = key === 'transition' ? transition.fade : value
  }
  return out as TargetAndTransition
}

function reduceVariant(variant: Variant): Variant {
  if (typeof variant === 'function') {
    return (custom, current, velocity) => {
      const resolved = variant(custom, current, velocity)
      return typeof resolved === 'string' ? resolved : reduceTarget(resolved)
    }
  }
  return reduceTarget(variant)
}

/** 把一组 variants 降级为只有淡入淡出（去掉位移、缩放；过渡统一为 160ms 淡入淡出，取消编排延迟） */
export function reduceVariants(variants: Variants): Variants {
  const out: Variants = {}
  for (const [name, variant] of Object.entries(variants)) {
    out[name] = reduceVariant(variant)
  }
  return out
}

const reducePress = (): PressPreset => ({ whileTap: {}, transition: transition.fade })

export interface MotionPresets {
  fade: Variants
  rise: Variants
  menu: Variants
  menuAbove: Variants
  dialog: Variants
  overlay: Variants
  sheetRight: Variants
  sheetBottom: Variants
  toast: Variants
  list: Variants
  listItem: Variants
  press: PressPreset
  pressLarge: PressPreset
  /** layout / layoutId 共享元素过渡；减弱动效时为短淡入 */
  layout: Transition
}

const full: MotionPresets = {
  fade,
  rise,
  menu: menuFrom('top'),
  menuAbove: menuFrom('bottom'),
  dialog,
  overlay,
  sheetRight: sheetFrom('right'),
  sheetBottom: sheetFrom('bottom'),
  toast,
  list,
  listItem,
  press,
  pressLarge,
  layout: spring.shared,
}

const reduced: MotionPresets = {
  fade: reduceVariants(fade),
  rise: reduceVariants(rise),
  menu: reduceVariants(full.menu),
  menuAbove: reduceVariants(full.menuAbove),
  dialog: reduceVariants(dialog),
  overlay: reduceVariants(overlay),
  // 抽屉没有淡入属性，降级后只能瞬间出现；给它补上透明度
  sheetRight: reduceVariants(withOpacity(full.sheetRight)),
  sheetBottom: reduceVariants(withOpacity(full.sheetBottom)),
  toast: reduceVariants(toast),
  list,
  listItem: reduceVariants(listItem),
  press: reducePress(),
  pressLarge: reducePress(),
  layout: transition.fade,
}

function withOpacity(variants: Variants): Variants {
  const set = (v: Variant | undefined, opacity: number): Variant => {
    if (!v || typeof v === 'function') return { opacity }
    return { ...v, opacity }
  }
  return {
    hidden: set(variants.hidden, 0),
    visible: set(variants.visible, 1),
    exit: set(variants.exit, 0),
  }
}

/** 按是否减弱动效取一整套预设（reduce 通常 = useReducedMotion() || 应用内设置） */
export function presets(reduce = false): MotionPresets {
  return reduce ? reduced : full
}

/** 给 <MotionConfig {...motionConfig}>：跟随系统"减弱动效"，默认过渡用进场档 */
export const motionConfig = { reducedMotion: 'user', transition: transition.enter } as const
