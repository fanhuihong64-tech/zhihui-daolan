import { describe, expect, it } from 'vitest'
import {
  browserPendingStore,
  FINGERPRINT_MARKER,
  FINGERPRINT_SAMPLE_BYTES,
  fingerprintFile,
  fingerprintRanges,
  isFingerprint,
  PENDING_KEY,
  type PendingUpload,
} from '../src/upload/resume.ts'

const MB = 1024 * 1024

/** 虚拟大文件：只在 slice 被要的时候才生成那一段，能记账「一共读了多少字节」 */
function fakeFile(
  size: number,
  value: (index: number) => number,
  name = 'walkthrough.mp4',
  lastModified = 1_700_000_000_000,
) {
  const state = { read: 0 }
  const file = {
    name,
    size,
    lastModified,
    slice(start: number, end: number) {
      const bytes = new Uint8Array(Math.max(0, end - start))
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = value(start + i)
      state.read += bytes.byteLength
      return { arrayBuffer: async () => bytes.buffer }
    },
  }
  return { file: file as unknown as File, state }
}

const clamp = (value: number) => ((value % 251) + 251) % 251

function record(patch: Partial<PendingUpload> = {}): PendingUpload {
  return {
    uploadId: 'u-old',
    projectId: 'p1',
    fingerprint: `${FINGERPRINT_MARKER}${'a'.repeat(48)}`,
    name: 'walkthrough.mp4',
    contentType: 'video/mp4',
    size: 30,
    received: 20,
    originalName: 'walkthrough.mp4',
    originalSize: 30,
    keepOriginal: false,
    updatedAt: 1_700_000_000_000,
    ...patch,
  }
}

function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() {
      return values.size
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => {
      values.delete(key)
    },
    setItem: (key, value) => {
      values.set(key, value)
    },
  }
}

describe('大文件抽样指纹（T34 P1）', () => {
  it('同一个文件稳定，64 位 hex 且带标记', async () => {
    const { file } = fakeFile(300 * MB, clamp)
    const first = await fingerprintFile(file)
    const second = await fingerprintFile(file)
    expect(first).toBe(second)
    expect(first).toMatch(/^[0-9a-f]{64}$/)
    expect(first?.slice(0, FINGERPRINT_MARKER.length)).toBe(FINGERPRINT_MARKER)
    expect(isFingerprint(first)).toBe(true)
    expect(isFingerprint('a'.repeat(64))).toBe(false)
  })

  it('抽样段改一个字节就变；文件名、修改时间、大小也会影响指纹', async () => {
    const base = fakeFile(300 * MB, clamp).file
    const headChanged = fakeFile(300 * MB, (i) => (i === 5 ? clamp(6) : clamp(i))).file
    const middleChanged = fakeFile(300 * MB, (i) =>
      i === Math.floor((300 * MB - FINGERPRINT_SAMPLE_BYTES) / 2) + 10 ? 7 : clamp(i),
    ).file
    const tailChanged = fakeFile(300 * MB, (i) => (i === 300 * MB - 10 ? 9 : clamp(i))).file
    const renamed = fakeFile(300 * MB, clamp, 'other.mp4').file
    const touched = fakeFile(300 * MB, clamp, 'walkthrough.mp4', 1_700_000_001_000).file
    const resized = fakeFile(300 * MB + 1, clamp).file

    const reference = await fingerprintFile(base)
    expect(await fingerprintFile(headChanged)).not.toBe(reference)
    expect(await fingerprintFile(middleChanged)).not.toBe(reference)
    expect(await fingerprintFile(tailChanged)).not.toBe(reference)
    expect(await fingerprintFile(renamed)).not.toBe(reference)
    expect(await fingerprintFile(touched)).not.toBe(reference)
    expect(await fingerprintFile(resized)).not.toBe(reference)
  })

  it('300MB 的文件只读三段抽样，不整份读进内存', async () => {
    const { file, state } = fakeFile(300 * MB, clamp)
    await fingerprintFile(file)
    expect(state.read).toBe(FINGERPRINT_SAMPLE_BYTES * 3)
    expect(state.read).toBeLessThan((300 * MB) / 50)
  })

  it('没有 SubtleCrypto（非安全上下文）时返回 null，退回普通上传', async () => {
    const { file } = fakeFile(300 * MB, clamp)
    await expect(fingerprintFile(file, null)).resolves.toBeNull()
  })

  it('抽样区间：小文件只抽一遍，大文件头中尾各一段', () => {
    expect(fingerprintRanges(3 * MB)).toEqual([{ start: 0, end: 3 * MB }])
    expect(fingerprintRanges(300 * MB)).toEqual([
      { start: 0, end: MB },
      { start: Math.floor((300 * MB - MB) / 2), end: Math.floor((300 * MB - MB) / 2) + MB },
      { start: 299 * MB, end: 300 * MB },
    ])
  })
})

describe('未传完的本地记录（T34 P1）', () => {
  it('存、读、删；坏数据与缺字段的条目直接丢掉', () => {
    const storage = memoryStorage()
    const store = browserPendingStore(storage)
    expect(store.list()).toEqual([])

    store.save(record())
    expect(store.list()).toHaveLength(1)
    expect(store.list()[0]?.uploadId).toBe('u-old')

    // 同一会话再存一次只留最新一条
    store.save(record({ received: 25 }))
    expect(store.list()).toHaveLength(1)
    expect(store.list()[0]?.received).toBe(25)

    storage.setItem(
      PENDING_KEY,
      JSON.stringify([record(), { uploadId: 'broken' }, null, { ...record(), fingerprint: 'x' }]),
    )
    expect(store.list().map((item) => item.uploadId)).toEqual(['u-old'])

    store.remove('u-old')
    expect(store.list()).toEqual([])
  })

  it('没有 localStorage 时是空实现，不抛错', () => {
    const store = browserPendingStore(undefined)
    expect(store.list()).toEqual([])
    expect(() => store.save(record())).not.toThrow()
    expect(() => store.remove('u-old')).not.toThrow()
  })
})
