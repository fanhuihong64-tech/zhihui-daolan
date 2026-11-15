import type { Device, DeviceSlot, Space } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import { Button, Dialog, Field, Input, Notice, Select, Tabs } from '@zhijing/ui'
import { type FormEvent, useEffect, useState } from 'react'
import { api } from '../../api/client.ts'
import { claimToNewSlot } from './field-actions.ts'
import { groupDeviceCode, parseDeviceCodeInput } from './fleet.ts'
import { HEADING_OPTIONS, type PixelPoint, PositionMap } from './position-map.tsx'

/**
 * 认领设备码（路径 A）：终端屏幕上显示 8 位设备码，在这里输入并绑到待安装的设备位，或当场新建一个。
 * 输入容错：大小写、空格、连字符、全角；0 O 1 I 不在字母表里，不猜，直接提示。
 */
export function ClaimDialog({
  open,
  onOpenChange,
  projectId,
  pendingSlots,
  spaces,
  initialCode,
  initialSlotId,
  onClaimed,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string
  pendingSlots: readonly DeviceSlot[]
  spaces: readonly Space[]
  initialCode?: string | undefined
  initialSlotId?: string | undefined
  onClaimed: (device: Device) => void
}) {
  const [raw, setRaw] = useState('')
  const [target, setTarget] = useState<'existing' | 'new'>('existing')
  const [slotId, setSlotId] = useState('')
  const [name, setName] = useState('')
  const [spaceId, setSpaceId] = useState('none')
  // 第七件 9：当场新建的设备位也能选空间、点位置（可跳过，行为同现状）
  const [position, setPosition] = useState<PixelPoint | null>(null)
  const [heading, setHeading] = useState('none')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setRaw((initialCode ?? '').toUpperCase())
    const first = initialSlotId ?? pendingSlots[0]?.id ?? ''
    setTarget(pendingSlots.length > 0 ? 'existing' : 'new')
    setSlotId(first)
    setName('')
    setSpaceId(spaces.length === 1 ? (spaces[0]?.id ?? 'none') : 'none')
    setPosition(null)
    setHeading('none')
    setError(null)
  }, [open, initialCode, initialSlotId, pendingSlots, spaces])

  const space = spaces.find((s) => s.id === spaceId)
  const pickSpace = (v: string) => {
    setSpaceId(v)
    setPosition(null)
  }
  const headingDeg = heading === 'none' ? null : Number(heading)

  const parsed = parseDeviceCodeInput(raw)
  const ready = parsed.valid && (target === 'existing' ? Boolean(slotId) : name.trim().length > 0)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!ready) return
    setBusy(true)
    setError(null)
    try {
      const device =
        target === 'existing'
          ? await api.deviceSlot.claim(
              { deviceCode: parsed.code, slotId, replace: false },
              { context: { idempotencyKey: crypto.randomUUID() } },
            )
          : await claimToNewSlot(parsed.code, {
              projectId,
              name: name.trim(),
              spaceId: spaceId === 'none' ? null : spaceId,
              position: position && space ? { pixel: position, floor: space.floor } : null,
              heading: headingDeg,
            })
      onClaimed(device)
    } catch (err) {
      const u = toUserFacingError(err)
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
      title="认领设备码"
      description={
        <span className="max-tablet:sr-only">
          终端开机后屏幕上会显示 8 位设备码，10 分钟内有效。认领后终端几秒内自动完成激活
        </span>
      }
      width="fullscreen"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="zj-claim" loading={busy} disabled={!ready}>
            认领
          </Button>
        </>
      }
    >
      <form id="zj-claim" onSubmit={submit} className="flex flex-col gap-4 pb-1">
        <Field
          label="设备码"
          hint={
            parsed.problem
              ? undefined
              : parsed.valid
                ? `将认领 ${groupDeviceCode(parsed.code)}`
                : '不分大小写，空格和横线会自动去掉'
          }
          error={parsed.problem}
        >
          <Input
            size="lg"
            value={raw}
            onChange={(e) => setRaw(e.target.value.toUpperCase())}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="ABCD EFGH"
            className="font-mono tabular-nums"
            autoFocus
          />
        </Field>

        <Tabs
          aria-label="绑定到"
          value={target}
          onValueChange={(v) => setTarget(v as 'existing' | 'new')}
          items={[
            {
              value: 'existing',
              label: '待安装的设备位',
              count: pendingSlots.length,
              disabled: pendingSlots.length === 0,
            },
            { value: 'new', label: '新建设备位' },
          ]}
        />
        {target === 'existing' ? (
          <Field label="设备位">
            <Select
              aria-label="设备位"
              value={slotId}
              onValueChange={setSlotId}
              options={pendingSlots.map((s) => ({ value: s.id, label: s.name }))}
            />
          </Field>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-1 gap-3 tablet:grid-cols-2">
              <Field label="名称">
                <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
              </Field>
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
            </div>
            {space?.basemap && (
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1">
                  <p className="text-small font-medium text-text-primary">
                    「您在这里」的位置（可跳过）
                  </p>
                  <p className="text-small text-text-muted">
                    点底图上终端要装的地方；不点就先不标位置，之后在设备位详情里补
                  </p>
                </div>
                <PositionMap
                  space={space}
                  value={position}
                  heading={headingDeg}
                  onChange={setPosition}
                />
                <Field label="屏幕朝向" hint="屏幕正面朝哪个方向（正北为 0°）">
                  <Select
                    aria-label="屏幕朝向"
                    value={heading}
                    onValueChange={setHeading}
                    options={HEADING_OPTIONS}
                  />
                </Field>
              </div>
            )}
          </div>
        )}
        {error && <Notice tone="danger">{error}</Notice>}
      </form>
    </Dialog>
  )
}
