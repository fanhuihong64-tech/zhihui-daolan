import { readFileSync } from 'node:fs'
import {
  type PackageManifest,
  packageDeviceSchema,
  packageManifestSchema,
  packagePoisSchema,
} from '@zhijing/contract'
import { pixelToPseudo } from '@zhijing/core'
import {
  contentHash,
  DEFAULT_TERMINAL,
  keyIdOf,
  languageChain,
  makeDelta,
  normalizeLang,
  pickAudio,
  pickDeviceLayer,
  privateKeyFromSeed,
  publicKeyBytes,
  readZip,
  searchKeysOf,
  sha256Hex,
  signManifest,
  verifyManifest,
  writeZip,
} from '@zhijing/pack'
import { describe, expect, it } from 'vitest'

interface Vector {
  seedBase64: string
  publicKeyBase64: string
  keyId: string
  files: Array<{ path: string; sha256: string; size: number; dataUtf8: string }>
  contentHash: string
  manifestBase64: string
  signatureBase64: string
  projection: {
    frame: { width: number; height: number; maxLevel: number; zoomOffset: number }
    points: Array<{ x: number; y: number; lng: number; lat: number }>
  }
  v11: {
    manifest: Parameters<typeof languageChain>[0] & Parameters<typeof pickDeviceLayer>[0]
    chains: Array<{ lang: string; chain: string[] }>
    audio: {
      poi: Parameters<typeof pickAudio>[1]
      cases: Array<{
        lang: string
        target: 'terminal' | 'h5'
        file: string | null
        actualLang: string | null
        fallback: boolean | null
      }>
    }
    device: Array<{ slotId: string | null; deviceId: string | null; file: string | null }>
    deviceNoRoot: { slotId: string; deviceId: string; file: string | null }
  }
}

// 与 android/core/src/test/resources/package-v1.json 是同一份（Kotlin 侧 ContentFormatTest 读那份）
const vector: Vector = JSON.parse(
  readFileSync(new URL('./vectors/package-v1.json', import.meta.url), 'utf8'),
)

describe('内容包 v1 测试向量', () => {
  const key = privateKeyFromSeed(Buffer.from(vector.seedBase64, 'base64'))
  const manifest = Buffer.from(vector.manifestBase64, 'base64')

  it('文件哈希与内容哈希（按 path 字节序逐行 path\\tsha256\\tsize）', () => {
    for (const f of vector.files) {
      expect(sha256Hex(f.dataUtf8)).toBe(f.sha256)
      expect(Buffer.byteLength(f.dataUtf8)).toBe(f.size)
    }
    expect(contentHash(vector.files)).toBe(vector.contentHash)
    expect(contentHash([...vector.files].reverse())).toBe(vector.contentHash)
  })

  it('公钥、密钥标识与 Ed25519 签名（确定性）', () => {
    const pub = publicKeyBytes(key)
    expect(pub.toString('base64')).toBe(vector.publicKeyBase64)
    expect(keyIdOf(pub)).toBe(vector.keyId)
    expect(signManifest(manifest, key).trim()).toBe(vector.signatureBase64)
    expect(verifyManifest(manifest, vector.signatureBase64, pub)).toBe(true)
  })

  it('改一个字节或换公钥都验不过', () => {
    const pub = publicKeyBytes(key)
    const tampered = Buffer.from(manifest)
    tampered[0] = (tampered[0] ?? 0) ^ 1
    expect(verifyManifest(tampered, vector.signatureBase64, pub)).toBe(false)
    const other = publicKeyBytes(privateKeyFromSeed(Buffer.alloc(32, 7)))
    expect(verifyManifest(manifest, vector.signatureBase64, other)).toBe(false)
    expect(verifyManifest(manifest, 'AAAA', pub)).toBe(false)
  })

  it('像素 → 伪经纬度与 @zhijing/core 一致（Kotlin 侧照抄公式）', () => {
    for (const p of vector.projection.points) {
      const got = pixelToPseudo(vector.projection.frame, p.x, p.y)
      expect(got.lng).toBeCloseTo(p.lng, 12)
      expect(got.lat).toBeCloseTo(p.lat, 12)
    }
  })
})

describe('内容包 v1.1 测试向量（选取规则）', () => {
  const v = vector.v11
  it('回退链', () => {
    for (const c of v.chains) expect(languageChain(v.manifest, c.lang)).toEqual(c.chain)
  })
  it('讲解音频选择', () => {
    for (const c of v.audio.cases) {
      const got = pickAudio(v.manifest, v.audio.poi, c.lang, c.target)
      expect([got?.ref.file ?? null, got?.lang ?? null, got?.fallback ?? null]).toEqual([
        c.file,
        c.actualLang,
        c.fallback,
      ])
    }
  })
  it('设备层选用', () => {
    for (const c of v.device) expect(pickDeviceLayer(v.manifest, c.slotId, c.deviceId)).toBe(c.file)
    const n = v.deviceNoRoot
    expect(pickDeviceLayer({ ...v.manifest, files: [] }, n.slotId, n.deviceId)).toBe(n.file)
  })
})

describe('zip（只存储）', () => {
  it('写入再读回，字节不变且输出确定', () => {
    const entries = [
      { path: 'manifest.json', data: Buffer.from('{}\n') },
      { path: 'blobs/中文.bin', data: Buffer.from([0, 1, 2, 255]) },
    ]
    const zip = writeZip(entries)
    expect(writeZip(entries).equals(zip)).toBe(true)
    const back = readZip(zip)
    expect(back.map((e) => e.path)).toEqual(['manifest.json', 'blobs/中文.bin'])
    expect(Buffer.from(back[1]?.data ?? []).equals(entries[1]?.data ?? Buffer.alloc(0))).toBe(true)
  })
})

describe('差分包', () => {
  const file = (path: string, data: string) => ({
    path,
    sha256: sha256Hex(data),
    size: Buffer.byteLength(data),
    role: 'pois' as const,
  })
  const manifestOf = (files: ReturnType<typeof file>[], seq: number): PackageManifest => ({
    format: 'zhijing.package',
    formatVersion: 1,
    projectId: 'p1',
    projectNames: [{ lang: 'zh-Hans', text: '测试' }],
    releaseSeq: seq,
    contentHash: contentHash(files),
    generatedAt: new Date(0).toISOString(),
    keyId: vector.keyId,
    languages: ['zh-Hans'],
    defaultLanguage: 'zh-Hans',
    fallbackLanguages: ['zh-Hans'],
    timeZone: 'Asia/Shanghai',
    terminal: DEFAULT_TERMINAL,
    files,
  })

  it('只带新增与变化的文件，列出删除的路径', () => {
    const base = manifestOf([file('a.json', 'A'), file('b.json', 'B'), file('c.json', 'C')], 1)
    const targetFiles = [file('a.json', 'A'), file('b.json', 'B2'), file('d.json', 'D')]
    const target = manifestOf(targetFiles, 2)
    const bytes = new Map<string, Uint8Array>([
      ['manifest.json', Buffer.from('{}')],
      ['manifest.sig', Buffer.from('sig')],
      ['b.json', Buffer.from('B2')],
      ['d.json', Buffer.from('D')],
    ])
    const { delta, entries } = makeDelta(base, target, bytes)
    expect(delta.added.map((f) => f.path)).toEqual(['b.json', 'd.json'])
    expect(delta.removed).toEqual(['c.json'])
    expect(delta.baseContentHash).toBe(base.contentHash)
    expect(entries.map((e) => e.path)).toEqual([
      'delta.json',
      'manifest.json',
      'manifest.sig',
      'b.json',
      'd.json',
    ])
    expect(packageManifestSchema.safeParse(target).success).toBe(true)
  })
})

describe('打包规则', () => {
  it('M0 的 zh 规范成 zh-Hans', () => {
    expect(normalizeLang('zh')).toBe('zh-Hans')
    expect(normalizeLang('en')).toBe('en')
  })

  it('检索键：中文全拼与首字母，拉丁名称的首字母', () => {
    expect(searchKeysOf(['烈士陵园'])).toEqual(expect.arrayContaining(['lieshilingyuan', 'lsly']))
    expect(searchKeysOf(['GATE A'])).toEqual(expect.arrayContaining(['gatea', 'ga']))
  })

  it('设备专属与点位 schema 接受打包产物的形状', () => {
    expect(
      packageDeviceSchema.safeParse({
        deviceId: null,
        slotName: null,
        hereSpaceId: 's',
        hereX: 1,
        hereY: 2,
        headingDeg: null,
        diagonalInches: null,
        bottomHeightMm: null,
      }).success,
    ).toBe(true)
    expect(packagePoisSchema.safeParse({ pois: [] }).success).toBe(true)
  })
})
