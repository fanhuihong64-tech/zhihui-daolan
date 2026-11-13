import { describe, expect, it } from 'vitest'
import {
  clampOffset,
  doubleTapScale,
  fitScale,
  type GestureState,
  gestureDown,
  gestureMove,
  gestureUp,
  MAX_SCALE,
  needOriginal,
  pinchScale,
  preloadWindow,
  stepScale,
  swipeIntent,
  type View,
  wheelScale,
  zoomAt,
} from '../src/media/zoom.ts'

const PORTRAIT = { width: 1080, height: 1920 }
const LANDSCAPE = { width: 1920, height: 1080 }
const BOX = { width: 1000, height: 700 }

describe('fitScale（适合屏幕）', () => {
  it('竖图按高度收，横图按宽度收；小图不放大', () => {
    expect(fitScale(PORTRAIT, BOX)).toBeCloseTo(700 / 1920)
    expect(fitScale(LANDSCAPE, BOX)).toBeCloseTo(1000 / 1920)
    expect(fitScale({ width: 200, height: 100 }, BOX)).toBe(1)
  })

  it('尺寸缺失时退回 1，不出现 Infinity / NaN', () => {
    expect(fitScale({ width: 0, height: 0 }, BOX)).toBe(1)
    expect(fitScale(PORTRAIT, { width: 0, height: 0 })).toBe(1)
  })
})

describe('clampOffset（边界夹取）', () => {
  it('放大后不露白：左上不越界、右下不留空', () => {
    const view: View = { scale: 1, x: 200, y: 200 }
    expect(clampOffset(view, LANDSCAPE, BOX).x).toBe(0)
    expect(clampOffset(view, LANDSCAPE, BOX).y).toBe(0)
    const far: View = { scale: 1, x: -5000, y: -5000 }
    expect(clampOffset(far, LANDSCAPE, BOX)).toMatchObject({
      x: BOX.width - LANDSCAPE.width,
      y: BOX.height - LANDSCAPE.height,
    })
  })

  it('内容比框小时居中', () => {
    const view: View = { scale: 0.2, x: 999, y: -999 }
    expect(clampOffset(view, LANDSCAPE, BOX)).toMatchObject({
      x: (BOX.width - LANDSCAPE.width * 0.2) / 2,
      y: (BOX.height - LANDSCAPE.height * 0.2) / 2,
    })
  })
})

describe('zoomAt（以指针为中心缩放）', () => {
  it('指针下的图像点缩放前后停在同一个屏幕位置', () => {
    const view: View = { scale: 0.5, x: 10, y: 20 }
    const pointer = { x: 300, y: 250 }
    // 指针下的图像坐标
    const ix = (pointer.x - view.x) / view.scale
    const iy = (pointer.y - view.y) / view.scale
    const next = zoomAt(view, pointer, 1.2, LANDSCAPE, BOX)
    expect(next.scale).toBe(1.2)
    // 放大到内容仍大于框，不会因夹取改变中心（内容放大后两轴都超出框）
    expect(next.x + ix * next.scale).toBeCloseTo(pointer.x)
    expect(next.y + iy * next.scale).toBeCloseTo(pointer.y)
  })

  it('缩放夹在「适合屏幕 ~ 原图 4×」之间', () => {
    const view: View = { scale: 1, x: 0, y: 0 }
    const fit = fitScale(PORTRAIT, BOX)
    expect(zoomAt(view, { x: 0, y: 0 }, 0.01, PORTRAIT, BOX).scale).toBeCloseTo(fit)
    expect(zoomAt(view, { x: 0, y: 0 }, 99, PORTRAIT, BOX).scale).toBe(MAX_SCALE)
  })

  it('scale 为 0 时不产生 NaN', () => {
    const next = zoomAt({ scale: 0, x: 0, y: 0 }, { x: 10, y: 10 }, 1, LANDSCAPE, BOX)
    expect(Number.isFinite(next.x)).toBe(true)
    expect(Number.isFinite(next.y)).toBe(true)
  })
})

describe('缩放步进', () => {
  it('滚轮向下缩小、向上放大，且不超过上下限', () => {
    const fit = fitScale(PORTRAIT, BOX)
    expect(wheelScale(1, 100, fit)).toBeCloseTo(1 / 1.2)
    expect(wheelScale(1, -100, fit)).toBeCloseTo(1.2)
    expect(wheelScale(fit, 100, fit)).toBeCloseTo(fit)
    expect(wheelScale(4, -100, fit)).toBe(MAX_SCALE)
  })

  it('＋ / − 与双击在上下限内切换', () => {
    const fit = fitScale(PORTRAIT, BOX)
    expect(stepScale(1, 1, fit)).toBeCloseTo(1.2)
    expect(stepScale(1, -1, fit)).toBeCloseTo(1 / 1.2)
    // 适合屏幕 → 双击放大到 2×；再双击回到适合屏幕
    expect(doubleTapScale(fit, fit)).toBe(2)
    expect(doubleTapScale(2, fit)).toBeCloseTo(fit)
    // 小图的适合屏幕是 1，双击到 2
    expect(doubleTapScale(1, 1)).toBe(2)
  })

  it('捏合按两指距离变化', () => {
    const fit = fitScale(PORTRAIT, BOX)
    expect(pinchScale(1, 100, 200, fit)).toBe(2)
    expect(pinchScale(1, 100, 10, fit)).toBeCloseTo(fit)
    expect(pinchScale(1, 0, 200, fit)).toBe(1)
  })
})

describe('swipeIntent（滑动意图）', () => {
  it('左滑下一张、右滑上一张、下拉关闭、不到阈值不动', () => {
    expect(swipeIntent(-120, 10)).toBe('next')
    expect(swipeIntent(120, -10)).toBe('prev')
    expect(swipeIntent(10, 120)).toBe('close')
    expect(swipeIntent(20, 20)).toBeNull()
    expect(swipeIntent(10, 10)).toBeNull()
  })

  it('斜着滑时以主方向为准', () => {
    expect(swipeIntent(-100, 60)).toBe('next')
    expect(swipeIntent(20, 100)).toBe('close')
  })
})

describe('needOriginal（何时换原图）', () => {
  it('放大到 1 物理像素≈1 图像像素才换；缩略图本身够大就不换', () => {
    expect(needOriginal({ scale: 0.5, pixelRatio: 2, thumbWidth: 960, imageWidth: 4000 })).toBe(
      true,
    )
    expect(needOriginal({ scale: 0.3, pixelRatio: 2, thumbWidth: 960, imageWidth: 4000 })).toBe(
      false,
    )
    expect(needOriginal({ scale: 3, pixelRatio: 2, thumbWidth: 960, imageWidth: 900 })).toBe(false)
  })
})

describe('preloadWindow（解码窗口）', () => {
  it('当前与前后各一张，最多 3 张', () => {
    expect(preloadWindow(0, 5)).toEqual([0, 1])
    expect(preloadWindow(2, 5)).toEqual([1, 2, 3])
    expect(preloadWindow(4, 5)).toEqual([3, 4])
    expect(preloadWindow(0, 0)).toEqual([])
  })
})

describe('手势状态机', () => {
  const image = PORTRAIT
  const box = { width: 400, height: 700 }
  const fit = fitScale(image, box)
  const startView: View = { scale: fit, x: 0, y: 0 }
  const at = (id: number, x: number, y: number) => ({ id, x, y })

  it('单指落下进入拖动，移动后偏移跟手（放大时）', () => {
    const zoomed: View = { scale: fit * 2, x: -100, y: -100 }
    const down = gestureDown({ mode: 'idle' }, at(1, 100, 100), zoomed, fit)
    expect(down.state.mode).toBe('pan')
    const moved = gestureMove(down.state, at(1, 140, 130), image, box)
    expect(moved.state.mode).toBe('pan')
    expect(moved.view?.x).toBeCloseTo(-60)
    expect(moved.view?.y).toBeCloseTo(-70)
  })

  it('第二根手指落下进入捏合，距离变大就放大', () => {
    const down = gestureDown({ mode: 'idle' }, at(1, 100, 100), startView, fit)
    const pinch = gestureDown(down.state, at(2, 200, 100), startView, fit)
    expect(pinch.state.mode).toBe('pinch')
    const moved = gestureMove(pinch.state, at(2, 300, 100), image, box)
    expect(moved.view?.scale).toBeGreaterThan(startView.scale)
  })

  it('捏合抬起一根后重新起拖动，不跳变', () => {
    const down = gestureDown({ mode: 'idle' }, at(1, 100, 100), startView, fit)
    const pinch = gestureDown(down.state, at(2, 200, 100), startView, fit)
    const view: View = { scale: fit * 1.5, x: -20, y: -10 }
    const up = gestureUp(pinch.state, 2, view)
    expect(up.state.mode).toBe('pan')
    if (up.state.mode === 'pan') {
      expect(up.state.pointer.id).toBe(1)
      expect(up.state.origin).toEqual({ x: view.x, y: view.y })
    }
  })

  it('单指抬起给出位移量（用于切换 / 关闭）', () => {
    const down = gestureDown({ mode: 'idle' }, at(1, 100, 100), startView, fit)
    const moved = gestureMove(down.state, at(1, 40, 106), image, box)
    const up = gestureUp(moved.state, 1, startView)
    expect(up.state.mode).toBe('idle')
    expect(up.swipe).toMatchObject({ dx: -60, dy: 6 })
    expect(swipeIntent(up.swipe?.dx ?? 0, up.swipe?.dy ?? 0)).toBe('next')
  })

  it('未知手指抬起不改变状态', () => {
    const state: GestureState = { mode: 'idle' }
    expect(gestureUp(state, 9, startView).state).toEqual(state)
  })
})
