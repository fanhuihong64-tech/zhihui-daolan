import type { Device, DeviceSlot, Space } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import { Button, Dialog, Field, Input, Notice, Select, Tabs } from '@zhijing/ui'
import { type FormEvent, useEffect, useState } from 'react'
import { api } from '../../api/client.ts'
import { groupDeviceCode, parseDeviceCodeInput } from './fleet.ts'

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
    setError(null)
  }, [open, initialCode, initialSlotId, pendingSlots, spaces])

  const parsed = parseDeviceCodeInput(raw)
  const ready = parsed.valid && (target === 'existing' ? Boolean(slotId) : name.trim().length > 0)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!ready) return
    setBusy(true)
    setError(null)
    try {
      const device = await api.deviceSlot.claim(
        target === 'existing'
          ? { deviceCode: parsed.code, slotId, replace: false }
          : {
              deviceCode: parsed.code,
              newSlot: {
                projectId,
                name: name.trim(),
                spaceId: spaceId === 'none' ? null : spaceId,
              },
              replace: false,
            },
        { context: { idempotencyKey: crypto.randomUUID() } },
      )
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
      description="终端开机后屏幕上会显示 8 位设备码，10 分钟内有效。认领后终端几秒内自动完成激活"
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
          <div className="grid grid-cols-1 gap-3 tablet:grid-cols-2">
            <Field label="名称">
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
            </Field>
            <Field label="所属空间">
              <Select
                aria-label="所属空间"
                value={spaceId}
                onValueChange={setSpaceId}
                options={[
                  { value: 'none', label: '暂不指定' },
                  ...spaces.map((s) => ({ value: s.id, label: s.name.zh })),
                ]}
              />
            </Field>
          </div>
        )}
        {error && <Notice tone="danger">{error}</Notice>}
      </form>
    </Dialog>
  )
}
