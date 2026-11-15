import type { CustomizeOverview, CustomizeSlot } from '@zhijing/contract'
import { Badge, Checkbox, cx, focusRing, Select, Status } from '@zhijing/ui'
import { useState } from 'react'

export const SLOT_STATE_TEXT: Record<CustomizeSlot['state'], string> = {
  pending: '待安装',
  online: '在线',
  offline: '离线',
}

export function SlotState({ slot }: { slot: CustomizeSlot }) {
  if (slot.state === 'pending') return <Badge tone="neutral">待安装</Badge>
  return <Status kind={slot.state} label={SLOT_STATE_TEXT[slot.state]} />
}

/**
 * 设备位列表（单台 / 多台）：未激活（待安装）的也在。点名字编辑这一台；勾选多台后统一设置。
 * 「单独设置」= 这台用了自己的待机内容；「有单台设置」= 这台还改了别的项。
 */
export function SlotList({
  overview,
  current,
  checked,
  onOpen,
  onCheck,
}: {
  overview: CustomizeOverview
  /** 正在编辑的单台 */
  current: string | null
  checked: readonly string[]
  onOpen: (slotId: string) => void
  onCheck: (ids: string[]) => void
}) {
  const [type, setType] = useState('all')
  const slots = overview.slots.filter((x) => type === 'all' || x.deviceTypeId === type)
  const allOn = slots.length > 0 && slots.every((x) => checked.includes(x.id))
  const toggle = (id: string) =>
    onCheck(checked.includes(id) ? checked.filter((x) => x !== id) : [...checked, id])
  if (!overview.slots.length)
    return (
      <p className="text-small text-text-muted">
        项目里还没有设备位：先在「设备」里加设备位，不用等设备装好就能定制
      </p>
    )
  return (
    <div className="flex flex-col gap-2" data-testid="slot-list">
      <div className="flex flex-wrap items-center gap-2">
        <Checkbox
          label={allOn ? '取消全选' : `全选 ${slots.length} 台`}
          checked={allOn}
          onCheckedChange={(on) =>
            onCheck(
              on
                ? [...new Set([...checked, ...slots.map((x) => x.id)])]
                : checked.filter((id) => !slots.some((x) => x.id === id)),
            )
          }
        />
        {overview.deviceTypes.length > 1 && (
          <span className="ml-auto min-w-0 tablet:w-(--zj-layout-menu)">
            <Select
              aria-label="按设备类型筛选"
              size="sm"
              value={type}
              onValueChange={setType}
              options={[
                { value: 'all', label: '全部类型' },
                ...overview.deviceTypes.map((t) => ({
                  value: t.id,
                  label: t.name,
                  meta: `${t.slotCount} 台`,
                })),
              ]}
            />
          </span>
        )}
      </div>
      <ul className="flex max-h-(--zj-layout-popover) flex-col overflow-y-auto rounded-control border border-line-hairline">
        {slots.map((x) => (
          <li
            key={x.id}
            data-slot={x.name}
            className={cx(
              'flex items-center gap-2 border-b border-line-hairline px-2 last:border-b-0',
              current === x.id && 'bg-surface-raised',
            )}
          >
            <Checkbox
              aria-label={`选中 ${x.name}`}
              checked={checked.includes(x.id)}
              onCheckedChange={() => toggle(x.id)}
            />
            <button
              type="button"
              onClick={() => onOpen(x.id)}
              aria-current={current === x.id ? 'true' : undefined}
              className={cx(
                focusRing,
                'flex min-w-0 flex-1 flex-col items-start gap-1 rounded-tag py-2 text-left',
              )}
            >
              <span className="flex w-full min-w-0 items-center gap-2">
                <span
                  className={cx(
                    'truncate text-body',
                    current === x.id ? 'font-medium text-text-primary' : 'text-text-primary',
                  )}
                >
                  {x.name}
                </span>
                {x.ownStandby && <Badge tone="info">单独设置</Badge>}
                {!x.ownStandby && x.customized && <Badge tone="neutral">有单台设置</Badge>}
              </span>
              <span className="flex min-w-0 items-center gap-2 text-small text-text-muted">
                <SlotState slot={x} />
                <span className="truncate">
                  {x.deviceTypeName ?? '未分类型'}
                  {x.deviceName ? ` · ${x.deviceName}` : ' · 还没有设备'}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
