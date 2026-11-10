import { describe, expect, it } from 'vitest'
import { defaultPoiBlocks, mergePoiBlocks, type PoiMediaLike } from '../src/index.js'

const img = (id: string): PoiMediaLike => ({ id, kind: 'image' })
const vid = (id: string): PoiMediaLike => ({ id, kind: 'video' })

describe('mergePoiBlocks（R25 顺序与媒体自动合并）', () => {
  it('没存过顺序：默认 text → 图集（全部图片）→ 视频逐项 → audio', () => {
    expect(mergePoiBlocks(null, [img('a'), vid('v1'), img('b')])).toEqual([
      { kind: 'text' },
      { kind: 'gallery', mediaIds: ['a', 'b'] },
      { kind: 'media', mediaId: 'v1' },
      { kind: 'audio' },
    ])
    expect(mergePoiBlocks([], [])).toEqual([{ kind: 'text' }, { kind: 'audio' }])
    expect(defaultPoiBlocks([vid('v1')])).toEqual([
      { kind: 'text' },
      { kind: 'media', mediaId: 'v1' },
      { kind: 'audio' },
    ])
  })

  it('存过顺序后新挂图片：追加进已有图集，相对次序不变', () => {
    const stored = [
      { kind: 'media' as const, mediaId: 'v1' },
      { kind: 'gallery' as const, mediaIds: ['a'] },
      { kind: 'text' as const },
      { kind: 'audio' as const },
    ]
    expect(mergePoiBlocks(stored, [img('a'), img('b'), vid('v1')])).toEqual([
      { kind: 'media', mediaId: 'v1' },
      { kind: 'gallery', mediaIds: ['a', 'b'] },
      { kind: 'text' },
      { kind: 'audio' },
    ])
  })

  it('新挂图片且没有图集块：新建图集并插在 audio 之前；新视频逐项跟随', () => {
    const stored = [{ kind: 'text' as const }, { kind: 'audio' as const }]
    expect(mergePoiBlocks(stored, [img('a'), vid('v1')])).toEqual([
      { kind: 'text' },
      { kind: 'gallery', mediaIds: ['a'] },
      { kind: 'media', mediaId: 'v1' },
      { kind: 'audio' },
    ])
  })

  it('移除的媒体留下的残项被剔除：media 块、图集内单项、整块图集', () => {
    const stored = [
      { kind: 'text' as const },
      { kind: 'media' as const, mediaId: 'gone' },
      { kind: 'gallery' as const, mediaIds: ['gone1', 'keep'] },
      { kind: 'gallery' as const, mediaIds: ['gone2'] },
      { kind: 'audio' as const },
    ]
    expect(mergePoiBlocks(stored, [img('keep')])).toEqual([
      { kind: 'text' },
      { kind: 'gallery', mediaIds: ['keep'] },
      { kind: 'audio' },
    ])
  })

  it('重复认领只算一次：同一图片既在图集又单列时保留先到的一处；图集不收视频', () => {
    const stored = [
      { kind: 'gallery' as const, mediaIds: ['a', 'v1'] },
      { kind: 'media' as const, mediaId: 'a' },
      { kind: 'text' as const },
      { kind: 'text' as const },
    ]
    expect(mergePoiBlocks(stored, [img('a'), vid('v1')])).toEqual([
      { kind: 'gallery', mediaIds: ['a'] },
      { kind: 'text' },
      { kind: 'media', mediaId: 'v1' },
      { kind: 'audio' },
    ])
  })

  it('存过的顺序缺 text / audio 时补齐（text 在最前、audio 在最后）', () => {
    expect(mergePoiBlocks([{ kind: 'media' as const, mediaId: 'v1' }], [vid('v1')])).toEqual([
      { kind: 'text' },
      { kind: 'media', mediaId: 'v1' },
      { kind: 'audio' },
    ])
  })
})
