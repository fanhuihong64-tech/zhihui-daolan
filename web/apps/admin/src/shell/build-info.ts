/**
 * 后台自己的版本与构建提交（左下角显示，发版后一眼看出线上跑的是哪一次构建）。
 * 构建时由 vite.config.ts 注入：版本取 VITE_APP_VERSION（镜像构建参数 APP_VERSION = ZJ_VERSION；
 * 没注入时 vite.config.ts 回退到仓库根 package.json 的 version 并加 -dev 后缀（R8 返工），
 * 提交取 VITE_BUILD_COMMIT（镜像构建参数 GIT_SHA），没给时 vite.config.ts 自己读 git；都拿不到为空。
 * 显示口径走 ZJ 系列（@zhijing/core 的 formatZjVersion）：1.0.0 起显示 ZJ1.0，
 * 未发版回退构建显示 ZJ1.0-dev，0.x 老版本照原样（0.8.0），部署脚本的 dev 构建显示 dev。
 */
import { formatZjVersion } from '@zhijing/core'

export interface BuildInfo {
  /** 显示用版本：ZJ 系列（ZJ1.0）/ 老版本原样（0.8.0）；开发构建为 dev */
  version: string
  /** 7 位短提交；拿不到为 null */
  commit: string | null
}

const SHA = /^[0-9a-f]{7,40}$/i

/**
 * 把构建时拿到的原始值整理成显示用的版本与短提交（纯函数，单测覆盖）：
 * - 版本 `v0.8.0` → `0.8.0`；空、`0.0.0-dev` → `dev`；
 * - 部署脚本的 `dev-<提交>` 版本：版本记 dev，提交从里面取（没单独传提交时）；
 * - 提交只认十六进制，截成 7 位；`unknown`、空串当没有。
 */
export function describeBuild(rawVersion?: string | null, rawCommit?: string | null): BuildInfo {
  let version = (rawVersion ?? '').trim()
  let commit = (rawCommit ?? '').trim()
  const devSha = /^dev-([0-9a-f]{7,40})$/i.exec(version)
  if (devSha) {
    version = 'dev'
    if (!SHA.test(commit)) commit = devSha[1] ?? ''
  }
  if (!version || version === '0.0.0-dev') version = 'dev'
  version = version.replace(/^v(?=\d)/, '')
  if (version !== 'dev') version = formatZjVersion(version) ?? version
  return { version, commit: SHA.test(commit) ? commit.slice(0, 7).toLowerCase() : null }
}

/** 左下角那一行：「后台 0.8.0 · 2d3974c」 */
export function buildLabel(b: BuildInfo): string {
  return b.commit ? `后台 ${b.version} · ${b.commit}` : `后台 ${b.version}`
}

export const BUILD: BuildInfo = describeBuild(
  import.meta.env.VITE_APP_VERSION as string | undefined,
  import.meta.env.VITE_BUILD_COMMIT as string | undefined,
)
