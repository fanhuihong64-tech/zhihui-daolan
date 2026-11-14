/**
 * 「预览这台设备」入口：设备详情（已知设备位，直接打开）、终端定制与发布页（选一台再打开）。
 */
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { cx, icon, Menu } from '@zhijing/ui'
import { MonitorSmartphone } from 'lucide-react'
import { api } from '../../api/client.ts'
import { ObjButton } from '../../objects/components.tsx'

export function PreviewDeviceLink({
  projectId,
  slotId,
  source,
  className,
}: {
  projectId: string | undefined
  slotId: string
  source?: 'published' | 'draft'
  className?: string
}) {
  return (
    <Link
      to="/devices/preview"
      search={{ p: projectId, slot: slotId, ...(source ? { source } : {}) } as never}
      className={cx('zj-obj-btn', className)}
      data-variant="secondary"
      data-testid="preview-device-link"
    >
      <MonitorSmartphone {...icon} aria-hidden />
      预览这台设备
    </Link>
  )
}

/** 选一台设备位再打开预览；指定了 deviceId（定制的「单台」层）时直接打开它所在的设备位 */
export function PreviewDevicePicker({
  projectId,
  source,
  deviceId,
  slotId,
}: {
  projectId: string | undefined
  source: 'published' | 'draft'
  deviceId?: string | undefined
  /** 正在看的设备位（终端定制按设备位）：直接预览这一台 */
  slotId?: string | undefined
}) {
  const navigate = useNavigate()
  const slots = useQuery({
    queryKey: ['deviceSlot', 'list', projectId, 'preview'],
    enabled: !!projectId,
    queryFn: () => api.deviceSlot.list({ projectId: projectId as string, limit: 100 }),
  })
  const items = (slots.data?.items ?? []).filter((s) => s.status !== 'retired')
  const open = (slot: string) =>
    void navigate({ to: '/devices/preview', search: { p: projectId, slot, source } as never })
  const mine = slotId
    ? items.find((s) => s.id === slotId)
    : deviceId
      ? items.find((s) => s.currentDeviceId === deviceId)
      : undefined
  if (mine) return <PreviewDeviceLink projectId={projectId} slotId={mine.id} source={source} />
  if (!items.length) return null
  if (items.length === 1)
    return (
      <PreviewDeviceLink
        projectId={projectId}
        slotId={(items[0] as { id: string }).id}
        source={source}
      />
    )
  return (
    <Menu
      aria-label="预览哪台设备"
      align="end"
      trigger={
        <ObjButton variant="secondary">
          <MonitorSmartphone {...icon} aria-hidden />
          预览这台设备
        </ObjButton>
      }
      items={items.map((s) => ({ label: s.name, onSelect: () => open(s.id) }))}
    />
  )
}
