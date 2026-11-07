import { motion as tokens } from '@zhijing/tokens'
import type { TargetAndTransition, Transition, Variant, Variants } from 'motion'
import { describe, expect, it } from 'vitest'
import {
  distance,
  duration,
  ease,
  type MotionPresets,
  menuFrom,
  motionConfig,
  presets,
  reduceVariants,
  scale,
  sheetFrom,
  spring,
  staggerDelay,
  transition,
} from '../src/index.ts'

const TRANSFORM = ['x', 'y', 'z', 'scale', 'scaleX', 'scaleY', 'rotate', 'translateX', 'translateY']

/** 把 variant 解析成目标对象（函数型 variant 用给定 custom 求值） */
function resolve(v: Variant | undefined, custom: unknown = 0): TargetAndTransition {
  if (!v) return {}
  if (typeof v === 'function') {
    const r = v(custom, {}, {})
    if (typeof r === 'string') throw new Error('不应返回 variant 名')
    return r
  }
  return v
}

const variantSets = (p: MotionPresets) =>
  Object.entries(p).filter(([, v]) => v && typeof v === 'object' && 'hidden' in v) as [
    string,
    Variants,
  ][]

const dampingRatio = (s: { stiffness: number; damping: number; mass: number }) =>
  s.damping / (2 * Math.sqrt(s.stiffness * s.mass))
const overshoot = (zeta: number) =>
  zeta >= 1 ? 0 : Math.exp((-zeta * Math.PI) / Math.sqrt(1 - zeta * zeta))

describe('时长与曲线（与 tokens 同源）', () => {
  it('一条曲线 cubic-bezier(0.22, 1, 0.36, 1)', () => {
    expect(ease).toEqual([0.22, 1, 0.36, 1])
    expect(ease).toEqual(tokens.easing.standard)
  })

  it('时长档位：悬停/按压 120–180ms、菜单 160–220ms、进场/布局 300–350ms，上限 350ms', () => {
    expect(duration.press).toBeGreaterThanOrEqual(0.12)
    expect(duration.hover).toBeLessThanOrEqual(0.18)
    expect(duration.menu).toBeGreaterThanOrEqual(0.16)
    expect(duration.menu).toBeLessThanOrEqual(0.22)
    expect(duration.enter).toBeGreaterThanOrEqual(0.3)
    expect(duration.layout).toBeGreaterThanOrEqual(0.3)
    for (const [k, v] of Object.entries(duration)) expect(v, k).toBeLessThanOrEqual(0.35)
    expect(duration.enter).toBe(tokens.duration.enter / 1000)
  })

  it('简单 UI 过渡全部是同曲线的 tween，没有弹簧（不过冲）', () => {
    for (const [k, t] of Object.entries(transition)) {
      expect(t.type, k).toBe('tween')
      expect(t.ease, k).toEqual(ease)
    }
  })
})

describe('弹簧（只给拖拽、面板、共享元素）', () => {
  it('stiffness 380 / damping 34 起调，阻尼比 ≥0.85，过冲 <1%', () => {
    expect(spring.drag).toMatchObject({ type: 'spring', stiffness: 380, damping: 34 })
    for (const [k, s] of Object.entries(spring)) {
      const zeta = dampingRatio(s)
      expect(zeta, k).toBeGreaterThanOrEqual(0.85)
      expect(overshoot(zeta), k).toBeLessThan(0.01)
    }
  })
})

describe('编排、位移、缩放', () => {
  it('列表编排间隔 40ms，最多 6 项', () => {
    expect(staggerDelay(0)).toBe(0)
    expect(staggerDelay(1)).toBeCloseTo(0.04)
    expect(staggerDelay(5)).toBeCloseTo(0.2)
    expect(staggerDelay(6)).toBeCloseTo(0.2)
    expect(staggerDelay(100)).toBeCloseTo(0.2)
    expect(staggerDelay(-3)).toBe(0)
  })

  it('listItem 的延迟随 custom 序号变化且封顶', () => {
    const item = presets().listItem.visible
    expect((resolve(item, 2).transition as Transition).delay).toBeCloseTo(0.08)
    expect((resolve(item, 20).transition as Transition).delay).toBeCloseTo(0.2)
  })

  it('进场位移 6–12px，按压缩放 0.97–0.98', () => {
    for (const v of Object.values(distance)) {
      expect(v).toBeGreaterThanOrEqual(6)
      expect(v).toBeLessThanOrEqual(12)
    }
    expect(resolve(presets().rise.hidden).y).toBe(distance.enter)
    expect(presets().press.whileTap.scale).toBe(scale.press)
    expect(presets().pressLarge.whileTap.scale).toBe(scale.pressLg)
    for (const s of Object.values(scale)) {
      expect(s).toBeGreaterThanOrEqual(0.97)
      expect(s).toBeLessThanOrEqual(0.98)
    }
  })

  it('菜单与抽屉的方向', () => {
    expect(resolve(menuFrom('top').hidden).y).toBe(-distance.enterSm)
    expect(resolve(menuFrom('bottom').hidden).y).toBe(distance.enterSm)
    expect(resolve(menuFrom('left').hidden).x).toBe(-distance.enterSm)
    expect(resolve(sheetFrom('right').hidden).x).toBe('100%')
    expect(resolve(sheetFrom('bottom').hidden).y).toBe('100%')
    expect(resolve(sheetFrom('right').visible).transition).toBe(spring.panel)
  })
})

describe('预设结构', () => {
  it('每组 variants 都有 hidden / visible / exit', () => {
    for (const [name, v] of variantSets(presets())) {
      expect(Object.keys(v).sort(), name).toEqual(['exit', 'hidden', 'visible'])
    }
  })

  it('完整与减弱两套预设的 key 一致', () => {
    expect(Object.keys(presets(true)).sort()).toEqual(Object.keys(presets(false)).sort())
  })

  it('所有过渡时长不超过 350ms', () => {
    for (const [name, v] of variantSets(presets())) {
      for (const state of ['visible', 'exit'] as const) {
        const t = resolve(v[state]).transition as Transition | undefined
        if (t?.type === 'tween') expect(t.duration, `${name}.${state}`).toBeLessThanOrEqual(0.35)
      }
    }
  })

  it('MotionConfig 跟随系统减弱动效', () => {
    expect(motionConfig.reducedMotion).toBe('user')
  })
})

describe('减弱动效：降级为淡入淡出', () => {
  const reduced = presets(true)

  it('任何 variant 都没有位移、缩放、旋转，过渡统一为 160ms 淡入淡出', () => {
    for (const [name, v] of variantSets(reduced)) {
      for (const state of ['hidden', 'visible', 'exit'] as const) {
        const target = resolve(v[state], 4)
        for (const key of TRANSFORM)
          expect(target, `${name}.${state}.${key}`).not.toHaveProperty(key)
        if (target.transition) expect(target.transition, `${name}.${state}`).toBe(transition.fade)
      }
    }
    expect(transition.fade.duration).toBe(0.16)
  })

  it('需要可见性变化的 variant 保留透明度（抽屉补上了淡入）', () => {
    for (const name of [
      'fade',
      'rise',
      'menu',
      'dialog',
      'sheetRight',
      'sheetBottom',
      'toast',
      'listItem',
    ] as const) {
      expect(resolve(reduced[name].hidden).opacity, name).toBe(0)
      expect(resolve(reduced[name].visible).opacity, name).toBe(1)
    }
  })

  it('编排延迟被取消，按压不再缩放，共享元素改为淡入', () => {
    expect(resolve(reduced.listItem.visible, 5).transition).toBe(transition.fade)
    expect(reduced.press.whileTap).toEqual({})
    expect(reduced.layout).toBe(transition.fade)
  })

  it('reduceVariants 可用于自定义 variants，且不改原对象', () => {
    const custom: Variants = {
      hidden: { opacity: 0, x: -20, rotate: 3 },
      visible: { opacity: 1, x: 0, rotate: 0 },
    }
    const r = reduceVariants(custom)
    expect(r.hidden).toEqual({ opacity: 0 })
    expect(custom.hidden).toEqual({ opacity: 0, x: -20, rotate: 3 })
  })
})
