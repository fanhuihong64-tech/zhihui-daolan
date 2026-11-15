import { useQuery } from '@tanstack/react-query'
import { useMatches } from '@tanstack/react-router'
import type { EntityRef, IntentObject, Session } from '@zhijing/contract'
import type { EntityRecord, FrecencyStore, IntentContext } from '@zhijing/intent'
// 只取这个小模块：意图引擎本体（拼音词库）按需懒加载，不能被外壳静态带进主包
import { deviceNumberAliases } from '@zhijing/intent/aliases'
import { useMemo } from 'react'
import { api } from '../../api/client.ts'
import { useDevices, usePois, useSpaces } from '../../api/queries.ts'
import type { CurrentProject } from '../project.ts'
import { useSelection } from '../selection.ts'

const MODULE_BY_PATH: [RegExp, IntentObject][] = [
  [/^\/projects/, 'project'],
  [/^\/space/, 'space'],
  [/^\/content/, 'content'],
  [/^\/devices/, 'device'],
  [/^\/release/, 'release'],
  [/^\/customize/, 'terminal'],
  [/^\/insight/, 'insight'],
  [/^\/settings\/members/, 'member'],
  [/^\/settings\/roles/, 'role'],
  [/^\/settings\/audit/, 'audit'],
  [/^\/settings\/org/, 'org'],
  [/^\/$/, 'home'],
]

export function moduleOfPath(path: string): IntentObject | undefined {
  return MODULE_BY_PATH.find(([re]) => re.test(path))?.[1]
}

/** ⌘K 的上下文：当前项目、当前空间（只有一个时）、所在模块、选中对象、可搜索的实体、权限 */
export function useIntentContext(
  session: Session,
  current: CurrentProject,
  frecency: FrecencyStore | undefined,
  active: boolean,
): IntentContext {
  const projectId = current.project?.id
  const can = (p: string) => session.permissions.includes(p as never)
  const spaces = useSpaces(active ? projectId : undefined)
  const pois = usePois(active && can('space.poi.read') ? projectId : undefined)
  const devices = useDevices(projectId, active && can('device.unit.read') && Boolean(projectId))
  const members = useQuery({
    queryKey: ['member', 'list'],
    queryFn: () => api.member.list({ limit: 100 }),
    enabled: active && can('identity.member.read'),
  })
  const roles = useQuery({
    queryKey: ['role', 'list'],
    queryFn: async () => (await api.role.list()).items,
    enabled: active && can('identity.role.read'),
  })
  const selection = useSelection()
  const matches = useMatches()
  const path = matches[matches.length - 1]?.pathname ?? '/'

  return useMemo(() => {
    const entities: EntityRecord[] = []
    for (const p of current.projects)
      entities.push({ type: 'project', id: p.id, name: p.name, aliases: [p.code], meta: p.code })
    for (const s of spaces.data ?? [])
      entities.push({
        type: 'space',
        id: s.id,
        name: s.name.zh,
        ...(s.name.en ? { aliases: [s.name.en] } : {}),
        projectId: s.projectId,
        meta: current.project?.name,
      })
    for (const p of pois.data ?? [])
      entities.push({
        type: 'poi',
        id: p.id,
        name: p.name.zh,
        ...(p.name.en ? { aliases: [p.name.en] } : {}),
        projectId: p.projectId,
      })
    for (const d of devices.data ?? [])
      entities.push({
        type: 'device',
        id: d.id,
        name: d.name,
        aliases: [
          ...[d.assetTag, d.serialNumber].filter((x): x is string => Boolean(x)),
          // 现场按编号叫设备：「3 号机」
          ...deviceNumberAliases(d.name),
        ],
        projectId: d.projectId,
        meta: d.assetTag ?? undefined,
      })
    for (const m of members.data?.items ?? [])
      if (m.userId !== session.user.id)
        entities.push({ type: 'member', id: m.id, name: m.displayName, meta: m.role.name })
    for (const r of roles.data ?? []) entities.push({ type: 'role', id: r.key, name: r.name })

    const onlySpace = spaces.data?.length === 1 ? spaces.data[0] : undefined
    const ref = (type: EntityRef['type'], id: string, name: string): EntityRef => ({
      type,
      id,
      name,
    })
    return {
      now: new Date(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai',
      permissions: new Set(session.permissions),
      currentProject: current.project
        ? ref('project', current.project.id, current.project.name)
        : undefined,
      currentSpace: onlySpace ? ref('space', onlySpace.id, onlySpace.name.zh) : undefined,
      currentModule: moduleOfPath(path),
      selection,
      entities,
      frecency,
    }
  }, [
    session,
    current.project,
    current.projects,
    spaces.data,
    pois.data,
    devices.data,
    members.data,
    roles.data,
    selection,
    path,
    frecency,
  ])
}
