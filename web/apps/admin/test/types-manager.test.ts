import { describe, expect, it } from 'vitest'
import { moveBy, moveItem } from '../src/pages/space-editor/drag-sort.ts'
import {
  createUndoSlot,
  deleteConfirmText,
  makeSnapshot,
  mergeConfirmText,
  restoredTypeOrder,
  undoFocusReturn,
  undoNoticeText,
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
        sort: 70,
        poiCount: 2,
      } as never,
      ['p1', 'p2'],
      null,
    )
    expect(snap.poiIds).toEqual(['p1', 'p2'])
    expect(snap.targetName).toBe('未分类')
    expect(snap.removedType.iconKey).toBe('ic_poi_scenic')
  })
  it('快照带删除前的 sort 与全量顺序（C07 撤销归位用）', () => {
    const snap = makeSnapshot(
      'delete',
      { id: 't2', name: { zh: '停车场' }, iconKey: null, sort: 70, poiCount: 0 } as never,
      [],
      null,
      ['t1', 't2', 't3'],
    )
    expect(snap.removedType.sort).toBe(70)
    expect(snap.orderIds).toEqual(['t1', 't2', 't3'])
  })
})

describe('撤销后顺序恢复（C07）', () => {
  it('删中间位置：重建项回到原位，不跑到末尾', () => {
    // 删除前 [a,b,c,d]，删 b；重建后服务端顺序 [a,c,d,b2]（新项在末尾）
    expect(restoredTypeOrder(['a', 'b', 'c', 'd'], 'b', 'b2', ['a', 'c', 'd', 'b2'])).toEqual([
      'a',
      'b2',
      'c',
      'd',
    ])
  })
  it('删末尾：顺序不变', () => {
    expect(restoredTypeOrder(['a', 'b'], 'b', 'b2', ['a', 'b2'])).toEqual(['a', 'b2'])
  })
  it('删第一位：重建项回到第一位', () => {
    expect(restoredTypeOrder(['a', 'b', 'c'], 'a', 'a2', ['b', 'c', 'a2'])).toEqual([
      'a2',
      'b',
      'c',
    ])
  })
  it('期间新建的类型保留在末尾（按当前相对顺序）', () => {
    // 删 b 后又新建 e，服务端顺序 [a,c,d,e,b2]
    expect(restoredTypeOrder(['a', 'b', 'c', 'd'], 'b', 'b2', ['a', 'c', 'd', 'e', 'b2'])).toEqual([
      'a',
      'b2',
      'c',
      'd',
      'e',
    ])
  })
  it('期间又删掉的类型不再出现在恢复顺序里', () => {
    expect(restoredTypeOrder(['a', 'b', 'c', 'd'], 'b', 'b2', ['a', 'd', 'b2'])).toEqual([
      'a',
      'b2',
      'd',
    ])
  })
})

describe('弹窗内撤销行（C09）', () => {
  it('删除文案：已删除「X」', () => {
    const snap = makeSnapshot(
      'delete',
      { id: 't2', name: { zh: '停车场' }, iconKey: null, sort: 70, poiCount: 3 } as never,
      ['p1'],
      { name: { zh: '景点' } },
      ['t1', 't2'],
    )
    expect(undoNoticeText(snap)).toBe('已删除「停车场」')
  })
  it('合并文案：已合并「X」到「Y」', () => {
    const snap = makeSnapshot(
      'merge',
      { id: 't2', name: { zh: '观景台' }, iconKey: null, sort: 30, poiCount: 1 } as never,
      ['p1'],
      { name: { zh: '景点' } },
      ['t1', 't2'],
    )
    expect(undoNoticeText(snap)).toBe('已合并「观景台」到「景点」')
  })
  it('两处入口共用同一槽：弹窗行先撤销后，toast 再取为 null（不重复执行）', () => {
    const slot = createUndoSlot<string>()
    slot.set('snap')
    expect(slot.take()).toBe('snap') // 弹窗内撤销行 take 成功
    expect(slot.take()).toBeNull() // toast 的 onUndo 再 take 得到 null，只提示已撤销
  })
  it('撤销行消失后的焦点归还（第四轮 C09）：丢焦点才还，先还触发按钮、再退标题', () => {
    // 没把焦点移进撤销行过：不管
    expect(undoFocusReturn({ noticeHadFocus: false, focusLost: true, savedConnected: true })).toBe(
      'none',
    )
    // 焦点在弹窗别处（用户已移走）：不打扰
    expect(undoFocusReturn({ noticeHadFocus: true, focusLost: false, savedConnected: true })).toBe(
      'none',
    )
    // 焦点随行卸载会丢 + 触发按钮还在：还给它
    expect(undoFocusReturn({ noticeHadFocus: true, focusLost: true, savedConnected: true })).toBe(
      'saved',
    )
    // 触发按钮也没了：退到弹窗标题，别落 body
    expect(undoFocusReturn({ noticeHadFocus: true, focusLost: true, savedConnected: false })).toBe(
      'title',
    )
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
