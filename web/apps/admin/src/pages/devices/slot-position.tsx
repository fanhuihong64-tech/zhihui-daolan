import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { DeviceSlot, Space } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import { Button, Dialog, Field, icon, Notice, Select, useToast } from '@zhijing/ui'
import { MapPin } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../api/client.ts'
import { locateAction } from './field.ts'
import { HEADING_OPTIONS, type PixelPoint, PositionMap } from './position-map.tsx'

/**
 * 「去标注」：跳到空间页并选中这个设备位，在那边的大底图上标位置。
 * 空间页读 ?space= 与 ?slot= 定位（见 space.tsx）。
 * 没有所属空间时（R14）不再灰着禁用；但只有项目一个空间都没有才改叫「先建空间」（F5），
 * 项目已有空间时仍叫「去标注」：带设备位跳空间页，选好空间把位落到底图上即归属。
 * projectSpaceCount 由调用方用已加载的项目空间列表给出（不为这个按钮新发请求）。
 */
export function GoLocateButton({
  slot,
  projectSpaceCount,
}: {
  slot: DeviceSlot
  projectSpaceCount: number
}) {
  const navigate = useNavigate()
  const action = locateAction(slot, projectSpaceCount)
  if (action.kind === 'create-space')
    return (
      <Button
        size="sm"
        variant="secondary"
        leading={<MapPin {...icon} aria-hidden />}
        title="这个项目还没有空间，先去空间页建一个"
        onClick={() => void navigate({ to: '/space', search: action.search as never })}
      >
        先建空间
      </Button>
    )
  return (
    <Button
      size="sm"
      variant="secondary"
      leading={<MapPin {...icon} aria-hidden />}
      title={
        action.kind === 'pick-space'
          ? '这个设备位还没归属空间，去空间页选一个空间再标位置'
          : undefined
      }
      onClick={() =>
        void navigate({
          to: '/space',
          search: action.search as never,
        })
      }
    >
      去标注
    </Button>
  )
}

/**
 * 调整设备位位置（第七件 10①）：在所属空间的底图上点选「您在这里」、选朝向，
 * 保存走 deviceSlot.update；保存后终端下次同步按新位置显示，本弹窗统一提示「已保存并下发终端」。
 * 空间可改：换空间等于把终端挪到另一张底图，位置必须在新空间里重新点选。
 */
export function SlotPositionDialog({
  slot,
  spaces,
  open,
  onOpenChange,
  onSaved,
  stacked,
}: {
  slot: DeviceSlot
  spaces: readonly Space[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved?: () => void
  /** 从详情抽屉（Sheet）里打开时传：弹窗整体抬层，抽屉被压暗、不外露（R13） */
  stacked?: boolean
}) {
  const client = useQueryClient()
  const { toast } = useToast()
  const [spaceId, setSpaceId] = useState<string>('none')
  const [position, setPosition] = useState<PixelPoint | null>(null)
  const [heading, setHeading] = useState('none')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setSpaceId(slot.spaceId ?? 'none')
    setPosition(slot.position?.pixel ?? null)
    setHeading(slot.heading === null ? 'none' : String(slot.heading))
    setError(null)
  }, [open, slot])

  const space = spaces.find((s) => s.id === spaceId)
  const headingDeg = heading === 'none' ? null : Number(heading)

  const pickSpace = (v: string) => {
    setSpaceId(v)
    // 位置是底图坐标：换空间后旧坐标没有意义，清空让用户在新底图上重新点
    if (v !== (slot.spaceId ?? 'none')) setPosition(null)
    else setPosition(slot.position?.pixel ?? null)
  }

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await api.deviceSlot.update(
        {
          id: slot.id,
          expectedVersion: slot.version,
          spaceId: spaceId === 'none' ? null : spaceId,
          position: position && space ? { pixel: position, floor: space.floor } : null,
          heading: headingDeg,
        },
        { context: { idempotencyKey: crypto.randomUUID() } },
      )
      toast({
        title: '已保存并下发终端',
        description: '终端下次同步时按新位置显示「您在这里」',
        tone: 'success',
      })
      void client.invalidateQueries({ queryKey: ['deviceSlot'] })
      void client.invalidateQueries({ queryKey: ['device'] })
      onSaved?.()
      onOpenChange(false)
    } catch (e) {
      const u = toUserFacingError(e)
      setError(`${u.reason}。${u.action}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!busy}
      stacked={stacked}
      width="fullscreen"
      title={`调整「${slot.name}」的位置`}
      description={
        // 手机上整屏，说明文字会让地图被挤出可视区：小屏只留给读屏
        <span className="max-tablet:sr-only">
          位置是设备位的配置：换终端不换位置。在底图上点终端要装的地方，箭头是屏幕正对的方向
        </span>
      }
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            保存位置
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2 pb-1 tablet:gap-4">
        <div className="grid grid-cols-1 gap-2 tablet:grid-cols-2 tablet:gap-3">
          <Field label="所属空间">
            <Select
              aria-label="所属空间"
              value={spaceId}
              onValueChange={pickSpace}
              options={[
                { value: 'none', label: '暂不指定' },
                ...spaces.map((s) => ({ value: s.id, label: s.name.zh })),
              ]}
            />
          </Field>
          <Field label="屏幕朝向" hint="屏幕正面朝哪个方向（正北为 0°）">
            <Select
              aria-label="屏幕朝向"
              value={heading}
              onValueChange={setHeading}
              options={HEADING_OPTIONS}
            />
          </Field>
        </div>
        {space?.basemap ? (
          <PositionMap space={space} value={position} heading={headingDeg} onChange={setPosition} />
        ) : (
          <p className="text-small text-text-muted">
            {space
              ? '这个空间还没有底图，先在空间页上传底图再来点选位置。也可以用「去标注」到空间页处理。'
              : '先选一个空间，才能在它的底图上点位置。只改朝向也可以直接保存。'}
          </p>
        )}
        {position ? (
          <p className="text-small text-text-muted">
            当前点选：底图{' '}
            <span className="font-mono tabular-nums">
              {position.x}, {position.y}
            </span>
          </p>
        ) : (
          space &&
          slot.position && (
            <Notice tone="warning">换了空间还没点新位置，保存会清掉原来的位置</Notice>
          )
        )}
        {error && <Notice tone="danger">{error}</Notice>}
      </div>
    </Dialog>
  )
}
