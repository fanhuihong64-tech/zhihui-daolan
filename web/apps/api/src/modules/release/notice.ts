import type { UpdateContentNoticeKind, UpdateContentParams } from '@zhijing/contract'
import { formatZjVersion } from '@zhijing/core'

/** 提示条默认标题（≤ 20 字，终端直接显示） */
export const NOTICE_TITLE = '有新内容正在更新'

/**
 * 给人看的内容版本号。仓库里内容版本一直显示「v<序号>」，对外版本口径是 ZJ 号
 * （docs/版本与发布规范.md §1）：第 1 个内容版本 = ZJ1.1，第 2 个 = ZJ1.2……
 * 换算走同一个格式函数；异常时退回 v<序号>，不因版本串解析失败挡住下发。
 */
export function contentVersionLabel(seq: number): string {
  return formatZjVersion(`1.${seq}`) ?? `v${seq}`
}

/** 这次更新是什么：终端定制发布带提示（只改屏保 → standby），其余按内容更新 */
export function noticeKindOf(
  autoRollout: unknown,
): Exclude<UpdateContentNoticeKind, 'device_layer'> {
  const hint = (autoRollout as { noticeKind?: unknown } | null | undefined)?.noticeKind
  return hint === 'customize' || hint === 'standby' ? hint : 'content'
}

/** 终端心跳里的内容版本「v3 608a2806ea2e」→ 内容哈希；认不出来返回 null（按整包算） */
export function currentContentHash(contentVersion: string | null | undefined): string | null {
  if (!contentVersion) return null
  return /^v\d+\s+([0-9a-f]{6,64})$/i.exec(contentVersion.trim())?.[1] ?? null
}

/** 这台设备按差分/整包实际要下多少字节：差分基线对得上用差分大小，否则整包 */
export function estimatedBytesFor(
  params: Pick<UpdateContentParams, 'full' | 'deltas'>,
  hash: string | null,
): number {
  if (hash) {
    const delta = params.deltas.find((d) => d.baseContentHash === hash)
    if (delta) return delta.size
  }
  return params.full.size
}
