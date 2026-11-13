/**
 * 模块水位的纯函数（B4-3 第一步）。
 *
 * 水位 = 每个模块相关表 max(greatest(updated_at, deleted_at)) + 有效行数 + 终端定制草稿 dirty 数。
 * 数据库读取在 publish.pg.ts；这里只做合并、比较与模块归类，单测覆盖。
 */

import {
  PUBLISH_MODULES,
  type PublishModule,
  type PublishModuleMark,
  type PublishModuleMarks,
} from '@zhijing/contract'

/** 终端定制里算「待机与屏保」的字段前缀，其余草稿字段算「终端外观」 */
export const STANDBY_FIELD_PREFIXES = ['attract.', 'standby.'] as const

export function isStandbyField(key: string): boolean {
  return STANDBY_FIELD_PREFIXES.some((prefix) => key.startsWith(prefix))
}

export function emptyMark(): PublishModuleMark {
  return { at: null, rows: 0, dirty: 0 }
}

export function emptyMarks(): PublishModuleMarks {
  return {
    content: emptyMark(),
    space: emptyMark(),
    appearance: emptyMark(),
    standby: emptyMark(),
    brand: emptyMark(),
    notice: emptyMark(),
    phrase: emptyMark(),
  }
}

/** 合并同一模块的多张表：时间取最近，行数相加 */
export function mergeMarks(marks: readonly PublishModuleMark[]): PublishModuleMark {
  let at: string | null = null
  let rows = 0
  let dirty = 0
  for (const mark of marks) {
    if (mark.at !== null && (at === null || mark.at > at)) at = mark.at
    rows += mark.rows
    dirty += mark.dirty
  }
  return { at, rows, dirty }
}

export function sameMark(a: PublishModuleMark, b: PublishModuleMark): boolean {
  return a.at === b.at && a.rows === b.rows && a.dirty === b.dirty
}

export function sameMarks(a: PublishModuleMarks, b: PublishModuleMarks): boolean {
  return PUBLISH_MODULES.every((module) => sameMark(a[module], b[module]))
}

/**
 * 有待发布改动的模块。没有基线（从没发布过）时七个模块全部待发布——
 * 首次发布只能全量，这与 B4-3 的口径一致。
 */
export function pendingModules(
  current: PublishModuleMarks,
  baseline: PublishModuleMarks | null,
): PublishModule[] {
  if (!baseline) return [...PUBLISH_MODULES]
  return PUBLISH_MODULES.filter((module) => !sameMark(current[module], baseline[module]))
}

/** 一份终端定制草稿（或已发布快照）按模块拆字段 */
export function splitCustomizationFields(draft: Record<string, unknown>): {
  appearance: string[]
  standby: string[]
} {
  const appearance: string[] = []
  const standby: string[] = []
  for (const key of Object.keys(draft)) (isStandbyField(key) ? standby : appearance).push(key)
  return { appearance, standby }
}

/**
 * 某个终端定制方案草稿相对已发布内容，哪些模块是脏的。
 * dirty 口径与 CustomizationScheme.dirty 一致：从没发布过时草稿非空或换了模板即脏；
 * 发布过之后逐字段比较 + 模板是否换过。
 */
export function dirtyCustomizationModules(
  draft: Record<string, unknown>,
  published: Record<string, unknown> | null,
  templateId: string | null,
  publishedTemplateId: string | null,
): { appearance: boolean; standby: boolean } {
  // 草稿里删掉的字段也算改动：取两份的键并集
  const keys = splitCustomizationFields({ ...(published ?? {}), ...draft })
  const templateChanged = templateId !== publishedTemplateId
  const firstPublish = published === null
  const dirtyKey = (candidate: string) =>
    firstPublish || JSON.stringify(draft[candidate]) !== JSON.stringify(published?.[candidate])

  const standbyDirty = keys.standby.some(dirtyKey)
  const appearanceDirty = templateChanged || keys.appearance.some(dirtyKey)
  return { appearance: appearanceDirty, standby: standbyDirty }
}

/**
 * 终端定制草稿的模块水位：时间取脏方案里最近的 updated_at，dirty 记脏了几处。
 * 没有任何脏方案时 at 为 null（与「已清零」的水位相等，不会误报待发布）。
 */
export function customizationMark(
  rows: ReadonlyArray<{
    module: 'appearance' | 'standby'
    dirty: boolean
    updatedAt: Date
  }>,
  module: 'appearance' | 'standby',
): PublishModuleMark {
  let at: string | null = null
  let dirty = 0
  for (const row of rows) {
    if (row.module !== module || !row.dirty) continue
    dirty += 1
    const iso = row.updatedAt.toISOString()
    if (at === null || iso > at) at = iso
  }
  return { at, rows: dirty, dirty }
}

/** 一台在线运行中的设备（终端外观按范围估影响面用） */
export interface FleetDeviceInfo {
  id: string
  slotId: string | null
  deviceTypeId: string | null
  online: boolean
}

/** 终端定制的范围（与 terminal_customizations 的 scope_* 列一一对应） */
export interface DeviceScopeInfo {
  kind: 'project' | 'group' | 'device_type' | 'slot' | 'device'
  groupId: string | null
  deviceTypeId: string | null
  slotId: string | null
  deviceId: string | null
}

/** 范围 → 设备 ID 集合。项目级范围与空范围都算「全部设备」。 */
export function devicesForScopes(
  scopes: readonly DeviceScopeInfo[],
  devices: readonly FleetDeviceInfo[],
  groups: ReadonlyArray<{ id: string; deviceIds: readonly string[] }>,
): Set<string> {
  const all = new Set(devices.map((device) => device.id))
  if (scopes.length === 0) return all
  const out = new Set<string>()
  for (const scope of scopes) {
    if (scope.kind === 'project') return all
    if (scope.kind === 'device' && scope.deviceId && all.has(scope.deviceId))
      out.add(scope.deviceId)
    if (scope.kind === 'slot' && scope.slotId)
      for (const device of devices) if (device.slotId === scope.slotId) out.add(device.id)
    if (scope.kind === 'device_type' && scope.deviceTypeId)
      for (const device of devices)
        if (device.deviceTypeId === scope.deviceTypeId) out.add(device.id)
    if (scope.kind === 'group' && scope.groupId) {
      const group = groups.find((candidate) => candidate.id === scope.groupId)
      for (const id of group?.deviceIds ?? []) if (all.has(id)) out.add(id)
    }
  }
  return out
}
