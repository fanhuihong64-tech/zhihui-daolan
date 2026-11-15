import type { Space } from '@zhijing/contract'

/** 空间名称上限（与新建根空间一致） */
export const SPACE_NAME_MAX = 100

export type RenameSpace =
  | {
      ok: true
      input: { id: string; expectedVersion: number; name: Space['name'] }
    }
  | { ok: false; reason: 'empty' | 'too_long' | 'unchanged' }

/**
 * 空间树就地改名：把输入整理成 space.update 的参数。只改中文名，英文名原样带上；
 * 去掉首尾空白后为空、超长或与原名相同都不发请求。expectedVersion 取当前版本，别人先改过会得到 VERSION_CONFLICT。
 */
export function renameSpaceInput(
  space: Pick<Space, 'id' | 'version' | 'name'>,
  raw: string,
): RenameSpace {
  const zh = raw.trim()
  if (!zh) return { ok: false, reason: 'empty' }
  if (zh.length > SPACE_NAME_MAX) return { ok: false, reason: 'too_long' }
  if (zh === space.name.zh) return { ok: false, reason: 'unchanged' }
  return {
    ok: true,
    input: { id: space.id, expectedVersion: space.version, name: { ...space.name, zh } },
  }
}

export const RENAME_REASON: Record<'empty' | 'too_long', string> = {
  empty: '空间名称不能为空',
  too_long: `空间名称最多 ${SPACE_NAME_MAX} 个字`,
}
