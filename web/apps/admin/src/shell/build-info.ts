/**
 * 后台自己的版本与构建提交（左下角显示，发版后一眼看出线上跑的是哪一次构建）。
 * 构建时由 vite.config.ts 注入三个值：
 * - VITE_APP_VERSION：部署构建参数 APP_VERSION = ZJ_VERSION；没注入时回退到仓库
 *   package.json 的 version 并加 -dev 后缀（R8 返工）；
 * - VITE_REPO_VERSION：仓库 package.json 的 version（web/package.json，唯一来源）。
 *   部署脚本常传 `dev-<提交>`，这时用仓库版本显示正式号，不再只剩一个 dev；
 * - VITE_BUILD_COMMIT：镜像构建参数 GIT_SHA，没给时 vite.config.ts 自己读 git。
 * 显示口径走 ZJ 系列（@zhijing/core 的 formatZjVersion）：1.0.0 起显示 ZJ1.0，
 * 未发版回退构建显示 ZJ1.0-dev，0.x 老版本照原样（0.8.0）。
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
 * - 显式给了正式版本（`v1.0.2`、`1.0.2`）→ 以它为准；
 * - 部署脚本的 `dev-<提交>`：提交从里面取，版本用仓库版本显示（1.0.2 → ZJ1.0.2）；
 * - 空、`0.0.0-dev`、`dev` → 仓库版本加 -dev（1.0.2 → ZJ1.0.2-dev）；仓库版本也没有才显示 dev；
 * - 提交只认十六进制，截成 7 位；`unknown`、空串当没有。
 */
export function describeBuild(
  rawVersion?: string | null,
  rawCommit?: string | null,
  repoVersion?: string | null,
): BuildInfo {
  let version = (rawVersion ?? '').trim()
  let commit = (rawCommit ?? '').trim()
  const repo = (repoVersion ?? '').trim().replace(/^v(?=\d)/, '')
  const repoLabel = repo ? formatZjVersion(repo) : null
  const devLabel = repoLabel ? `${repoLabel}-dev` : 'dev'

  const devSha = /^dev-([0-9a-f]{7,40})$/i.exec(version)
  if (devSha) {
    version = repoLabel ?? 'dev'
    if (!SHA.test(commit)) commit = devSha[1] ?? ''
  } else if (!version || version === '0.0.0-dev' || version === 'dev') {
    version = devLabel
  } else {
    version = version.replace(/^v(?=\d)/, '')
    version = formatZjVersion(version) ?? version
  }
  return { version, commit: SHA.test(commit) ? commit.slice(0, 7).toLowerCase() : null }
}

/** 左下角那一行：「后台 0.8.0 · 2d3974c」 */
export function buildLabel(b: BuildInfo): string {
  return b.commit ? `后台 ${b.version} · ${b.commit}` : `后台 ${b.version}`
}

export const BUILD: BuildInfo = describeBuild(
  import.meta.env.VITE_APP_VERSION as string | undefined,
  import.meta.env.VITE_BUILD_COMMIT as string | undefined,
  import.meta.env.VITE_REPO_VERSION as string | undefined,
)
