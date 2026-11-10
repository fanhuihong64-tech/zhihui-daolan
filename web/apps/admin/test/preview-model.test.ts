import { describe, expect, it } from 'vitest'
import {
  buildPreviewModel,
  type PreviewFormState,
  previewBoundedWidthVh,
  previewFrame,
  stickyScrollPaddingTop,
} from '../src/pages/space-editor/preview-model.ts'

const media = [
  { id: 'm1', kind: 'image' as const, title: '正门' },
  { id: 'm2', kind: 'image' as const, title: '内景' },
  { id: 'm3', kind: 'video' as const, title: '航拍' },
]

function state(patch: Partial<PreviewFormState> = {}): PreviewFormState {
  return {
    name: '纪念馆',
    summary: '一句话介绍',
    body: '正文段落',
    status: 'active',
    closedReason: '',
    blocks: [{ kind: 'text' }, { kind: 'audio' }],
    media,
    hasAudio: true,
    ...patch,
  }
}

describe('实时大屏预览模型（R01）', () => {
  it('改介绍后预览出现新文字（读表单当前状态，不等保存）', () => {
    const model = buildPreviewModel(state({ summary: '刚改的新介绍' }))
    const text = model.blocks.find((b) => b.kind === 'text')
    expect(text?.text).toBe('刚改的新介绍')
    expect(model.title).toBe('纪念馆')
  })
  it('临时关闭：变灰标记与原因', () => {
    const model = buildPreviewModel(state({ status: 'closed', closedReason: '设备检修' }))
    expect(model.closed).toBe(true)
    expect(model.closedReason).toBe('设备检修')
  })
  it('没存顺序时新媒体自动进图集、视频逐项、音频在后', () => {
    const model = buildPreviewModel(state({ blocks: [] }))
    expect(model.blocks.map((b) => b.kind)).toEqual(['text', 'gallery', 'media', 'audio'])
    expect(model.blocks[1]?.items.map((m) => m.id)).toEqual(['m1', 'm2'])
  })
  it('存过顺序按顺序来，已移除的媒体不留残项', () => {
    const model = buildPreviewModel(
      state({
        blocks: [
          { kind: 'media', mediaId: 'gone' },
          { kind: 'media', mediaId: 'm3' },
          { kind: 'text' },
        ],
      }),
    )
    expect(model.blocks.some((b) => b.items.some((m) => m.id === 'gone'))).toBe(false)
    expect(model.blocks[0]?.items[0]?.id).toBe('m3')
    // 未认领的新图片 m1/m2 自动进图集块
    const gallery = model.blocks.find((b) => b.kind === 'gallery')
    expect(gallery?.items.map((m) => m.id)).toEqual(['m1', 'm2'])
  })
  it('竖/横屏尺寸', () => {
    expect(previewFrame('portrait')).toEqual({ w: 1080, h: 1920 })
    expect(previewFrame('landscape')).toEqual({ w: 1920, h: 1080 })
  })
  it('限高宽度换算（B13）：按宽高比整框缩放，高恰好压到视口百分比', () => {
    const portrait = previewFrame('portrait')
    const landscape = previewFrame('landscape')
    expect(previewBoundedWidthVh(portrait, 40)).toBe(22.5)
    expect(previewBoundedWidthVh(landscape, 40)).toBe(71.11)
    // 用换算出的宽度（vh）摆框，实际高 = 宽 × h/w，不超过目标 vh
    for (const f of [portrait, landscape]) {
      const heightVh = (previewBoundedWidthVh(f, 40) * f.h) / f.w
      expect(heightVh).toBeLessThanOrEqual(40.01)
      expect(heightVh).toBeGreaterThan(39.9)
    }
  })
  it('吸顶 scroll-padding 换算（C01）：盖住高度 = 外壳底边 − 容器顶边（实测边）', () => {
    // 桌面 1440 复验实测：外壳底边距滚动口顶 432（旧推导口径曾少算 24）
    expect(stickyScrollPaddingTop(532, 100)).toBe(432)
    // 平板 Sheet：同理按边算，不受内边距/负 top 组合影响
    expect(stickyScrollPaddingTop(459, 100)).toBe(359)
    // 折叠后块变矮，padding 跟着变小
    expect(stickyScrollPaddingTop(164, 100)).toBe(64)
    // 底边与顶边齐平为 0；底边在顶边之上钳制为 0，不为负
    expect(stickyScrollPaddingTop(100, 100)).toBe(0)
    expect(stickyScrollPaddingTop(90, 100)).toBe(0)
  })
})
