/**
 * 内容包打包工具（docs/内容包格式.md §7）。在 web/ 下：
 *
 *   pnpm --filter @zhijing/package-build start keygen
 *       生成开发签名密钥：打印 ZJ_PACKAGE_SIGNING_SEED=…（写进 web/.env，不入库）与公钥（base64，可入库）
 *   pnpm --filter @zhijing/package-build start build --project <ID> --out <目录> [--zip <文件>]
 *       [--seq 1] [--languages zh-Hans,en,ja,ko] [--here <空间ID>:<x>,<y>] [--slot <设备位名>]
 *       [--label-printed all|<点位ID,…>] [--generated-at <毫秒时间戳或 ISO>]
 *       [--device-layers] [--media-tier compact|standard|full] [--audio-formats opus,mp3]
 *   pnpm --filter @zhijing/package-build start delta --base <旧包目录> --target <新包目录> --out <差分 zip>
 *
 * 连接：DATABASE_URL（应用账号，RLS 生效，按项目所属租户设置 app.tenant_id）、DATABASE_ADMIN_URL（只用来查项目所属租户）；
 * 对象存储按 STORAGE_DRIVER 等环境变量（与 API 相同）。签名种子 ZJ_PACKAGE_SIGNING_SEED（32 字节 base64）。
 */

import { randomBytes } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { parseArgs } from 'node:util'
import { packageManifestSchema } from '@zhijing/contract'
import {
  buildPackage,
  keyIdOf,
  makeDelta,
  privateKeyFromSeed,
  publicKeyBytes,
  writeZip,
} from '@zhijing/pack'
import { createObjectStorage } from '@zhijing/storage'
import pg from 'pg'

async function readTree(dir: string) {
  const files = new Map<string, Uint8Array>()
  const walk = async (at: string) => {
    for (const entry of await readdir(at, { withFileTypes: true })) {
      const full = join(at, entry.name)
      if (entry.isDirectory()) await walk(full)
      else files.set(relative(dir, full).split('\\').join('/'), await readFile(full))
    }
  }
  await walk(dir)
  return files
}

/** --generated-at：毫秒时间戳或 ISO 8601，统一成 ISO UTC（固定它可以让同样的数据产出同样的包） */
function generatedAt(value: string | undefined) {
  if (!value) return undefined
  const date = new Date(/^\d+$/.test(value) ? Number(value) : value)
  if (Number.isNaN(date.getTime())) throw new Error(`--generated-at 不是有效时间：${value}`)
  return date.toISOString()
}

function signingKey() {
  const seed = process.env.ZJ_PACKAGE_SIGNING_SEED
  if (!seed) throw new Error('缺 ZJ_PACKAGE_SIGNING_SEED：先运行 keygen，把种子写进 web/.env')
  return privateKeyFromSeed(Buffer.from(seed, 'base64'))
}

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  if (command === 'keygen') {
    const seed = randomBytes(32)
    const pub = publicKeyBytes(privateKeyFromSeed(seed))
    console.log(`ZJ_PACKAGE_SIGNING_SEED=${seed.toString('base64')}`)
    console.log(`# 公钥（终端信任列表，可入库）：${pub.toString('base64')}  keyId=${keyIdOf(pub)}`)
    return
  }
  if (command === 'pubkey') {
    const pub = publicKeyBytes(signingKey())
    console.log(`${pub.toString('base64')}  keyId=${keyIdOf(pub)}`)
    return
  }
  if (command === 'build') {
    const { values } = parseArgs({
      args: rest,
      options: {
        project: { type: 'string' },
        out: { type: 'string' },
        zip: { type: 'string' },
        seq: { type: 'string', default: '1' },
        languages: { type: 'string' },
        here: { type: 'string' },
        slot: { type: 'string' },
        'label-printed': { type: 'string' },
        'device-layers': { type: 'boolean' },
        'media-tier': { type: 'string' },
        'audio-formats': { type: 'string' },
        'generated-at': { type: 'string' },
      },
    })
    if (!values.project || !values.out) throw new Error('需要 --project 与 --out')
    const admin = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL })
    await admin.connect()
    const tenant = (
      await admin.query<{ tenant_id: string }>('select tenant_id from projects where id = $1', [
        values.project,
      ])
    ).rows[0]
    await admin.end()
    if (!tenant) throw new Error(`找不到项目 ${values.project}`)
    let device: Parameters<typeof buildPackage>[2]['device']
    if (values.here) {
      const m = /^([^:]+):(-?[\d.]+),(-?[\d.]+)$/.exec(values.here)
      if (!m) throw new Error('--here 写成 <空间ID>:<x>,<y>（底图像素）')
      device = {
        deviceId: null,
        slotName: values.slot ?? null,
        hereSpaceId: m[1] as string,
        hereX: Number(m[2]),
        hereY: Number(m[3]),
        headingDeg: null,
        diagonalInches: null,
        bottomHeightMm: null,
      }
    }
    const printed = values['label-printed']
    const db = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await db.connect()
    try {
      const result = await buildPackage(db, createObjectStorage(), {
        projectId: values.project,
        tenantId: tenant.tenant_id,
        outDir: values.out,
        zipPath: values.zip,
        privateKey: signingKey(),
        releaseSeq: Number(values.seq),
        languages: values.languages?.split(',').map((s) => s.trim()),
        device,
        labelPrinted: printed === 'all' ? 'all' : printed?.split(','),
        deviceLayers: values['device-layers'] ?? false,
        mediaTier: values['media-tier'] as 'compact' | 'standard' | 'full' | undefined,
        audioFormats: values['audio-formats']
          ?.split(',')
          .map((s) => s.trim())
          .filter((s): s is 'opus' | 'mp3' => s === 'opus' || s === 'mp3'),
        generatedAt: generatedAt(values['generated-at']),
      })
      console.log(
        `✓ 内容包 v${result.manifest.releaseSeq}：${result.spaces} 个空间、${result.pois} 个点位，contentHash ${result.manifest.contentHash}`,
      )
    } finally {
      await db.end()
    }
    return
  }
  if (command === 'delta') {
    const { values } = parseArgs({
      args: rest,
      options: { base: { type: 'string' }, target: { type: 'string' }, out: { type: 'string' } },
    })
    if (!values.base || !values.target || !values.out) throw new Error('需要 --base --target --out')
    const base = packageManifestSchema.parse(
      JSON.parse(await readFile(join(values.base, 'manifest.json'), 'utf8')),
    )
    const targetFiles = await readTree(values.target)
    const target = packageManifestSchema.parse(
      JSON.parse(Buffer.from(targetFiles.get('manifest.json') ?? '').toString('utf8')),
    )
    const { delta, entries } = makeDelta(base, target, targetFiles)
    await writeFile(values.out, writeZip(entries))
    console.log(
      `✓ 差分包：新增或变化 ${delta.added.length} 个文件，删除 ${delta.removed.length} 个`,
    )
    return
  }
  throw new Error('用法：keygen | pubkey | build … | delta …（见 src/main.ts 顶部说明）')
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
