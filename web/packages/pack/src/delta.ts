/**
 * 差分包（docs/内容包格式.md §5）：目标版本的 manifest.json + manifest.sig + delta.json + 新增与变化的文件。
 * 终端拿当前槽 + 差分包拼出完整的目标版本，再按完整包同样的规则校验（签名、逐文件哈希、内容哈希）。
 */

import {
  PACKAGE_DELTA_FORMAT,
  PACKAGE_FORMAT_VERSION,
  type PackageDelta,
  type PackageManifest,
} from '@zhijing/contract'
import type { ZipEntry } from './format.ts'

export function makeDelta(
  base: PackageManifest,
  target: PackageManifest,
  targetFiles: ReadonlyMap<string, Uint8Array>,
): { delta: PackageDelta; entries: ZipEntry[] } {
  if (base.projectId !== target.projectId) throw new Error('差分包只能在同一项目的两个版本之间生成')
  const before = new Map(base.files.map((f) => [f.path, f.sha256]))
  const after = new Set(target.files.map((f) => f.path))
  const added = target.files.filter((f) => before.get(f.path) !== f.sha256)
  const removed = base.files.map((f) => f.path).filter((p) => !after.has(p))
  const delta: PackageDelta = {
    format: PACKAGE_DELTA_FORMAT,
    formatVersion: PACKAGE_FORMAT_VERSION,
    projectId: target.projectId,
    baseContentHash: base.contentHash,
    targetContentHash: target.contentHash,
    added,
    removed,
  }
  const entries: ZipEntry[] = [
    { path: 'delta.json', data: Buffer.from(`${JSON.stringify(delta, null, 2)}\n`) },
    ...['manifest.json', 'manifest.sig', ...added.map((f) => f.path)].map((path) => {
      const data = targetFiles.get(path)
      if (!data) throw new Error(`目标版本缺文件 ${path}`)
      return { path, data }
    }),
  ]
  return { delta, entries }
}
