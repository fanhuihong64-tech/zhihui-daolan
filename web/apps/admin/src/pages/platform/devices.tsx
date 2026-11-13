import type { PlatformDevice } from '@zhijing/contract'
import { DataTable, EmptyState, icon, Status, Tabs } from '@zhijing/ui'
import { Cpu } from 'lucide-react'
import { useState } from 'react'
import { usePlatformDevices } from '../../api/queries.ts'
import { useEnterUnit } from '../../shell/unit-bar.tsx'
import { appVersionLabel, formatMoment } from '../format.ts'
import { Page } from '../page.tsx'
import { LoadError, RowsSkeleton } from '../states.tsx'

const FILTERS = [
  { value: 'all', label: '全部' },
  { value: 'offline', label: '离线' },
  { value: 'online', label: '在线' },
] as const

/** 平台总控 · 设备总表：跨客户、跨项目只读；离线的排前面，点一行进入那个项目的设备页 */
export function PlatformDevicesPage() {
  const devices = usePlatformDevices()
  const { enter } = useEnterUnit()
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['value']>('all')
  const items = (devices.data?.items ?? []).filter((d) =>
    filter === 'all' ? true : filter === 'online' ? d.online : !d.online,
  )
  const offline = (devices.data?.items ?? []).filter((d) => !d.online).length

  return (
    <Page
      title="设备总表"
      description={
        devices.data
          ? `${devices.data.items.length} 台${devices.data.truncated ? '（只列前 500 台）' : ''} · 离线 ${offline} 台 · 只读，处理请进入项目`
          : '—'
      }
    >
      <Tabs
        aria-label="按在线状态筛选"
        value={filter}
        onValueChange={(v) => setFilter(v as typeof filter)}
        items={FILTERS.map((f) => ({ value: f.value, label: f.label }))}
      />
      {devices.error ? (
        <LoadError error={devices.error} onRetry={() => void devices.refetch()} />
      ) : !devices.data ? (
        <RowsSkeleton rows={6} />
      ) : devices.data.items.length === 0 ? (
        <EmptyState
          icon={<Cpu {...icon} aria-hidden />}
          title="还没有激活的设备"
          description="进入项目建设备位、拿激活码装机后，设备会出现在这里。"
        />
      ) : (
        <DataTable<PlatformDevice>
          aria-label="设备总表"
          rows={items}
          getRowId={(d) => d.id}
          viewportClassName="max-h-(--zj-layout-dialog-wide)"
          onRowOpen={(d) => enter(d.tenantId, { projectId: d.projectId })}
          columns={[
            { key: 'name', header: '设备', cell: (d) => d.name, grow: 2, mobile: 'title' },
            {
              key: 'status',
              header: '状态',
              cell: (d) => (
                <Status
                  kind={d.online ? 'online' : 'offline'}
                  label={
                    d.online
                      ? '在线'
                      : d.lastSeenAt
                        ? `离线 · ${formatMoment(d.lastSeenAt)}`
                        : '从没上线'
                  }
                />
              ),
              grow: 1.4,
              mobile: 'trailing',
            },
            { key: 'type', header: '类型', cell: (d) => d.deviceTypeName ?? '—' },
            { key: 'project', header: '项目', cell: (d) => d.projectName, grow: 1.4 },
            { key: 'tenant', header: '客户', cell: (d) => d.tenantName, grow: 1.4 },
            {
              key: 'version',
              header: '软件版本',
              // R8 返工：走 ZJ 口径（1.0.0 (1000000) → ZJ1.0 · 构建 1000000），悬停看原始串
              cell: (d) => (
                <span title={d.softwareVersion ?? undefined}>
                  {appVersionLabel(d.softwareVersion) ?? '—'}
                </span>
              ),
              mono: true,
              mobile: 'hidden',
            },
          ]}
        />
      )}
    </Page>
  )
}
