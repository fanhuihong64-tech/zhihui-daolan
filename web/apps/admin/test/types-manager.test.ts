import { describe, expect, it } from 'vitest'
import { moveBy, moveItem } from '../src/pages/space-editor/drag-sort.ts'
import {
  createUndoSlot,
  deleteConfirmText,
  makeSnapshot,
  mergeConfirmText,
  validateTypeIconFile,
} from '../src/pages/space-editor/types-manager-logic.ts'

describe('类型删除/合并确认文案（R23）', () => {
  it('删除写清 N 个点位转到 X', () => {
    expect(deleteConfirmText({ name: { zh: '景点' }, poiCount: 7 }, '未分类')).toContain(
      '7 个点位会转到「未分类」',
    )
  })
  it('合并写清来源点位数与目标', () => {
    const text = mergeConfirmText({ name: { zh: '观景台' }, poiCount: 3 }, { name: { zh: '景点' } })
    expect(text).toContain('3 个点位转到「景点」')
    expect(text).toContain('可以撤销')
  })
  it('快照保留被删类型与受影响点位', () => {
    const snap = makeSnapshot(
      'delete',
      {
        id: 't1',
        name: { zh: '景点' },
        iconKey: 'ic_poi_scenic',
        poiCount: 2,
      } as never,
      ['p1', 'p2'],
      null,
    )
    expect(snap.poiIds).toEqual(['p1', 'p2'])
    expect(snap.targetName).toBe('未分类')
    expect(snap.removedType.iconKey).toBe('ic_poi_scenic')
  })
})

describe('撤销快照槽（B08）', () => {
  it('同一事件里 set 的快照，之后 take 读得到（不依赖渲染周期）', () => {
    const slot = createUndoSlot<{ id: string }>()
    slot.set({ id: 'snap-1' })
    expect(slot.take()).toEqual({ id: 'snap-1' })
  })
  it('take 取走即清空，第二次取为 null（防重复撤销）', () => {
    const slot = createUndoSlot<string>()
    slot.set('a')
    expect(slot.take()).toBe('a')
    expect(slot.take()).toBeNull()
  })
  it('连续两次操作只保留最近一次快照', () => {
    const slot = createUndoSlot<string>()
    slot.set('first')
    slot.set('second')
    expect(slot.take()).toBe('second')
  })
  it('从未 set 过时 take 为 null', () => {
    expect(createUndoSlot<string>().take()).toBeNull()
  })
})

describe('类型图标上传校验（R24）', () => {
  it('SVG/PNG 且 ≤512 KB 通过', () => {
    expect(validateTypeIconFile({ name: 'a.svg', size: 1024, type: 'image/svg+xml' }).ok).toBe(true)
    expect(validateTypeIconFile({ name: 'a.png', size: 512 * 1024, type: 'image/png' }).ok).toBe(
      true,
    )
  })
  it('格式不对、超限、空文件都拒', () => {
    expect(validateTypeIconFile({ name: 'a.jpg', size: 10, type: 'image/jpeg' }).ok).toBe(false)
    expect(validateTypeIconFile({ name: 'a.svg', size: 512 * 1024 + 1, type: '' }).ok).toBe(false)
    expect(validateTypeIconFile({ name: 'a.svg', size: 0, type: '' }).ok).toBe(false)
  })
})

describe('拖动排序（R22）', () => {
  it('moveItem 把一项移到落点', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b'])
    expect(moveItem(['a', 'b'], 1, 1)).toEqual(['a', 'b'])
    expect(moveItem(['a', 'b'], 0, 5)).toEqual(['a', 'b'])
  })
  it('moveBy 键盘上下移越界不变', () => {
    expect(moveBy(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c'])
    expect(moveBy(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c'])
    expect(moveBy(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c'])
  })
})
