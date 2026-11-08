import type { DeviceType, IssuedActivationCode, Space } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import {
  Button,
  Dialog,
  Field,
  IconButton,
  Input,
  icon,
  Notice,
  Select,
  Sheet,
  Tabs,
  useToast,
} from '@zhijing/ui'
import { Check, Copy, FileSpreadsheet, Printer } from 'lucide-react'
import { type FormEvent, useEffect, useMemo, useState } from 'react'
import { api } from '../../api/client.ts'
import { useDeviceTypes } from '../../api/queries.ts'
import { batchNames, codeSheetRows, formatCode } from './fleet.ts'
import { LabelPreview, LabelSheet, usePrintLabels } from './labels.tsx'
import { HEADING_OPTIONS, type PixelPoint, PositionPicker } from './position-picker.tsx'
import { buildXlsx, downloadBytes, XLSX_MIME } from './xlsx.ts'

const ORIENTATION_OPTIONS = [
  { value: 'landscape', label: '横屏' },
  { value: 'portrait', label: '竖屏' },
  { value: 'auto', label: '跟随终端' },
]

const PAD_OPTIONS = [
  { value: '0', label: '不补零（1、2…）' },
  { value: '2', label: '两位（01、02…）' },
  { value: '3', label: '三位（001、002…）' },
]

const MAX_BATCH = 200

export interface CreateSlotsPreset {
  count?: number | undefined
}

/**
 * 新建设备位（抽屉）：先选设备类型（默认导览屏），屏幕规格与横竖屏按类型带出；
 * 名称按平台命名规则「<项目简称>-<位置>-<类型>-<序号>」自动生成（位置取底图上离落点最近的点位名，或手填），可改。
 * 单个可在底图上点选「您在这里」与朝向；批量按同一规则连续编号。
 */
export function CreateSlotsDialog({
  open,
  onOpenChange,
  projectId,
  projectName,
  spaces,
  preset,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string
  projectName: string
  spaces: readonly Space[]
  preset?: CreateSlotsPreset | undefined
  onCreated: (codes: IssuedActivationCode[]) => void
}) {
  const [mode, setMode] = useState<'single' | 'batch'>('single')
  const types = useDeviceTypes(open ? projectId : undefined)
  const usable = (types.data?.items ?? []).filter((t) => !t.hiddenInProject)
  const [typeId, setTypeId] = useState<string>('')
  const type: DeviceType | undefined =
    usable.find((t) => t.id === typeId) ?? usable.find((t) => t.key === 'guide') ?? usable[0]
  const [location, setLocation] = useState('')
  const [nameTouched, setNameTouched] = useState(false)
  const [prefixTouched, setPrefixTouched] = useState(false)
  const [name, setName] = useState('')
  const [prefix, setPrefix] = useState('')
  const [start, setStart] = useState('1')
  const [count, setCount] = useState('5')
  const [pad, setPad] = useState('2')
  const [spaceId, setSpaceId] = useState<string>('none')
  const [orientation, setOrientation] = useState('landscape')
  const [heading, setHeading] = useState('none')
  const [position, setPosition] = useState<PixelPoint | null>(null)
  const [ttl, setTtl] = useState('90')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 每次打开重置；⌘K「新建 5 个设备位」带来数量时直接进批量
  useEffect(() => {
    if (!open) return
    const n = preset?.count
    setMode(n && n > 1 ? 'batch' : 'single')
    setCount(String(n && n > 1 ? Math.min(n, MAX_BATCH) : 5))
    setName('')
    setNameTouched(false)
    setPrefixTouched(false)
    setTypeId('')
    setLocation('')
    setPrefix(`${projectName.replace(/(旅游区|景区)$/, '')}导览屏 `)
    setStart('1')
    setPad('2')
    setSpaceId(spaces.length === 1 ? (spaces[0]?.id ?? 'none') : 'none')
    setOrientation('landscape')
    setHeading('none')
    setPosition(null)
    setTtl('90')
    setError(null)
  }, [open, preset?.count, projectName, spaces])

  // 类型变了：横竖屏跟着类型的默认值
  useEffect(() => {
    if (type) setOrientation(type.orientation)
  }, [type])

  const space = spaces.find((s) => s.id === spaceId)

  // 按命名规则起名：类型、位置、落点、数量变化时重新取建议（用户改过名称后不再覆盖）
  const suggestCount = mode === 'batch' ? Math.min(Math.max(Number(count) || 1, 1), MAX_BATCH) : 1
  useEffect(() => {
    if (!open || !type) return
    let live = true
    const timer = setTimeout(() => {
      api.deviceSlot
        .suggestName(
          {
            projectId,
            deviceTypeId: type.id,
            spaceId: spaceId === 'none' ? null : spaceId,
            pixel: position,
            ...(location.trim() ? { location: location.trim() } : {}),
            count: suggestCount,
          },
          { context: { idempotencyKey: crypto.randomUUID() } },
        )
        .then((r) => {
          if (!live) return
          if (!nameTouched) setName(r.names[0] ?? '')
          if (!location.trim() && r.nearestPoi) setLocationHint(r.nearestPoi.name)
          else setLocationHint(null)
          // 批量：规则以 {序号} 结尾时，前缀 = 建议名去掉序号，起始号接着已有的编
          const first = r.names[0] ?? ''
          const seq = String(r.startSeq).padStart(2, '0')
          if (!prefixTouched && r.pattern.endsWith('{序号}') && first.endsWith(seq)) {
            setPrefix(first.slice(0, first.length - seq.length))
            setStart(String(r.startSeq))
            setPad('2')
          }
        })
        .catch(() => {})
    }, 250)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [open, type, projectId, spaceId, position, location, suggestCount, nameTouched, prefixTouched])
  const [locationHint, setLocationHint] = useState<string | null>(null)
  const n = Number(count)
  const startN = Number(start)
  const ttlN = Number(ttl)
  const countOk = Number.isInteger(n) && n >= 1 && n <= MAX_BATCH
  const startOk = Number.isInteger(startN) && startN >= 0 && startN <= 99_999
  const ttlOk = Number.isInteger(ttlN) && ttlN >= 1 && ttlN <= 365
  const names = useMemo(
    () =>
      countOk && startOk ? batchNames({ prefix, start: startN, count: n, pad: Number(pad) }) : [],
    [countOk, startOk, prefix, startN, n, pad],
  )
  const headingDeg = heading === 'none' ? null : Number(heading)
  const valid =
    ttlOk &&
    (mode === 'single' ? name.trim().length > 0 : countOk && startOk && prefix.trim().length > 0)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!valid) return
    setBusy(true)
    setError(null)
    // 同一次提交重试时复用幂等键：网络抖动不会生成两批激活码
    const context = { idempotencyKey: crypto.randomUUID() }
    try {
      const common = {
        projectId,
        spaceId: spaceId === 'none' ? null : spaceId,
        orientation: orientation as 'landscape' | 'portrait' | 'auto',
        activationCodeTtlDays: ttlN,
        ...(type ? { deviceTypeId: type.id, screen: type.screen } : {}),
      }
      if (mode === 'single') {
        const r = await api.deviceSlot.create(
          {
            ...common,
            name: name.trim(),
            heading: headingDeg,
            position: position && space ? { pixel: position, floor: space.floor } : null,
          },
          { context },
        )
        onCreated([r.activationCode])
      } else {
        const r = await api.deviceSlot.createBatch({ ...common, names, start: 1 }, { context })
        onCreated(r.items.map((i) => i.activationCode))
      }
    } catch (err) {
      const u = toUserFacingError(err)
      setError(`${u.reason}。${u.action}`)
    } finally {
      setBusy(false)
    }
  }

  const spaceOptions = [
    { value: 'none', label: '暂不指定' },
    ...spaces.map((s) => ({ value: s.id, label: s.name.zh })),
  ]

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => (busy ? undefined : onOpenChange(o))}
      title="新建设备位"
      description="设备位是项目里要装终端的位置。建好后生成激活码，终端输入激活码即绑定到这里"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="zj-create-slots"
            loading={busy}
            disabled={!valid}
          >
            {mode === 'single' ? '新建并生成激活码' : `新建 ${countOk ? n : ''} 个并生成激活码`}
          </Button>
        </div>
      }
    >
      <form id="zj-create-slots" onSubmit={submit} className="flex flex-col gap-4 pb-1">
        <Tabs
          aria-label="新建方式"
          value={mode}
          onValueChange={(v) => setMode(v as 'single' | 'batch')}
          items={[
            { value: 'single', label: '单个' },
            { value: 'batch', label: '批量' },
          ]}
        />
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-small font-medium text-text-primary">设备类型</legend>
          <div role="radiogroup" aria-label="设备类型" className="grid grid-cols-2 gap-2">
            {usable.map((t) => {
              const checked = t.id === type?.id
              return (
                // biome-ignore lint/a11y/useSemanticElements: 卡片式单选（两行文字），原生 radio 放不下规格说明
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  data-testid="zj-slot-type"
                  onClick={() => setTypeId(t.id)}
                  className={`flex flex-col items-start gap-1 rounded-control border px-3 py-2 text-left transition-colors ${
                    checked
                      ? 'border-text-primary bg-surface-hover'
                      : 'border-line-hairline hover:border-line-strong'
                  }`}
                >
                  <span className="text-body text-text-primary">{t.name}</span>
                  <span className="flex flex-col text-caption text-text-muted">
                    <span className="whitespace-nowrap">
                      {[
                        t.screen.diagonalInches ? `${t.screen.diagonalInches} 英寸` : null,
                        t.orientation === 'portrait' ? '竖屏' : '横屏',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    <span className="whitespace-nowrap">
                      {t.screen.widthPx}×{t.screen.heightPx}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        </fieldset>

        <Field
          label="位置"
          hint={
            locationHint
              ? `留空用离落点最近的点位「${locationHint}」`
              : '如「东门」；在底图上点了位置会自动取最近的点位名'
          }
          optional
        >
          <Input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={40} />
        </Field>

        {mode === 'single' ? (
          <Field label="名称" hint="按平台命名规则自动生成，可以改">
            <Input
              value={name}
              data-testid="zj-slot-name"
              onChange={(e) => {
                setName(e.target.value)
                setNameTouched(true)
              }}
              maxLength={100}
            />
          </Field>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-1 gap-3 tablet:grid-cols-4">
              <Field label="名称前缀" className="tablet:col-span-2">
                <Input
                  value={prefix}
                  onChange={(e) => {
                    setPrefix(e.target.value)
                    setPrefixTouched(true)
                  }}
                  maxLength={80}
                />
              </Field>
              <Field label="起始序号" error={startOk ? undefined : '0–99999'}>
                <Input
                  inputMode="numeric"
                  className="font-mono tabular-nums"
                  value={start}
                  onChange={(e) => setStart(e.target.value.replace(/\D/g, ''))}
                />
              </Field>
              <Field label="数量" error={countOk ? undefined : `1–${MAX_BATCH} 个`}>
                <Input
                  inputMode="numeric"
                  className="font-mono tabular-nums"
                  value={count}
                  onChange={(e) => setCount(e.target.value.replace(/\D/g, ''))}
                />
              </Field>
            </div>
            <Field label="序号位数">
              <Select
                aria-label="序号位数"
                value={pad}
                onValueChange={setPad}
                options={PAD_OPTIONS}
              />
            </Field>
            {names.length > 0 && (
              <p className="text-small text-text-secondary">
                将生成 <span className="font-mono text-text-primary tabular-nums">{names[0]}</span>
                {names.length > 1 && (
                  <>
                    {' '}
                    到{' '}
                    <span className="font-mono text-text-primary tabular-nums">
                      {names[names.length - 1]}
                    </span>
                    ，共 <span className="font-mono tabular-nums">{names.length}</span> 个
                  </>
                )}
              </p>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 tablet:grid-cols-2">
          <Field label="所属空间">
            <Select
              aria-label="所属空间"
              value={spaceId}
              onValueChange={setSpaceId}
              options={spaceOptions}
            />
          </Field>
          <Field
            label="屏幕方向"
            hint={
              type
                ? `${type.name}默认${type.orientation === 'portrait' ? '竖屏' : '横屏'}`
                : undefined
            }
          >
            <Select
              aria-label="屏幕方向"
              value={orientation}
              onValueChange={setOrientation}
              options={ORIENTATION_OPTIONS}
            />
          </Field>
        </div>

        {mode === 'single' && space?.basemap && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <p className="text-small font-medium text-text-primary">「您在这里」的位置</p>
              <p className="text-small text-text-muted">
                点底图上终端要装的地方。终端地图不自动转正，箭头方向按下面的朝向画
              </p>
            </div>
            <PositionPicker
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
        {mode === 'batch' && (
          <p className="text-small text-text-muted">
            批量新建先不定位置；装好后在每个设备位的详情里点选「您在这里」
          </p>
        )}

        <Field label="激活码有效期" hint="过期没用的码会自动失效，可随时重发">
          <Input
            inputMode="numeric"
            className="font-mono tabular-nums"
            value={ttl}
            onChange={(e) => setTtl(e.target.value.replace(/\D/g, ''))}
            trailing={<span className="text-small text-text-muted">天</span>}
          />
        </Field>
        {error && <Notice tone="danger">{error}</Notice>}
      </form>
    </Sheet>
  )
}

/**
 * 激活码只显示这一次：大号码、复制、打印标签（A4，带二维码与中文说明）、导出 Excel。
 * 关闭前没打印也没导出时再提醒一次。
 */
export function IssuedCodesDialog({
  codes,
  onClose,
  projectName,
  spaceName,
  formatDate,
}: {
  codes: IssuedActivationCode[] | null
  onClose: () => void
  projectName: string
  spaceName: (slotId: string) => string | undefined
  formatDate: (iso: string) => string
}) {
  const { toast } = useToast()
  const [view, setView] = useState<'codes' | 'preview'>('codes')
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const [confirmClose, setConfirmClose] = useState(false)
  const { print, portal } = usePrintLabels()
  const open = codes !== null

  useEffect(() => {
    if (open) {
      setView('codes')
      setSaved(false)
      setCopied(null)
      setConfirmClose(false)
    }
  }, [open])

  if (!codes) return portal
  const single = codes.length === 1 ? codes[0] : undefined
  const sheetProps = { codes, projectName, spaceName, formatDate }
  const stamp = new Date().toISOString().slice(0, 10)

  const copy = (text: string, id: string) => {
    void navigator.clipboard?.writeText(text)
    setCopied(id)
    setSaved(true)
    toast({ title: '已复制激活码' })
  }
  const exportXlsx = () => {
    const bytes = buildXlsx({
      name: '激活码',
      header: ['设备位', '激活码', '有效期至', '所属空间'],
      rows: codeSheetRows(codes, (id) => spaceName(id) ?? '', formatDate),
      widths: [28, 20, 16, 24],
    })
    downloadBytes(bytes, `${projectName}-激活码-${stamp}.xlsx`, XLSX_MIME)
    setSaved(true)
  }
  const printLabels = () => {
    print(<LabelSheet {...sheetProps} />)
    setSaved(true)
  }
  const requestClose = () => {
    if (!saved && !confirmClose) {
      setConfirmClose(true)
      return
    }
    onClose()
  }

  return (
    <>
      <Dialog
        open
        onOpenChange={(o) => !o && requestClose()}
        dismissible={false}
        width="wide"
        title={single ? '激活码已生成' : `已生成 ${codes.length} 个激活码`}
        description="明文只显示这一次，关掉后无法再查看。现在打印标签或导出表格交给安装人员"
        footer={
          <>
            <Button
              variant="ghost"
              leading={<FileSpreadsheet {...icon} aria-hidden />}
              onClick={exportXlsx}
            >
              导出 Excel
            </Button>
            {view === 'codes' ? (
              <Button
                variant="secondary"
                leading={<Printer {...icon} aria-hidden />}
                onClick={() => setView('preview')}
              >
                打印标签
              </Button>
            ) : (
              <Button variant="secondary" onClick={() => setView('codes')}>
                返回激活码
              </Button>
            )}
            {view === 'preview' ? (
              <Button
                variant="primary"
                leading={<Printer {...icon} aria-hidden />}
                onClick={printLabels}
              >
                打印
              </Button>
            ) : (
              <Button onClick={requestClose} variant={confirmClose ? 'danger' : 'primary'}>
                {confirmClose ? '仍然关闭' : '完成'}
              </Button>
            )}
          </>
        }
      >
        {view === 'preview' ? (
          <div className="flex flex-col gap-3 pb-1">
            <p className="text-small text-text-secondary">
              A4 纸，每页 8 枚，共{' '}
              <span className="font-mono tabular-nums">{Math.ceil(codes.length / 8)}</span>{' '}
              页；沿虚线裁开贴在终端背面
            </p>
            <LabelPreview {...sheetProps} />
          </div>
        ) : (
          <div className="flex flex-col gap-4 pb-1">
            {confirmClose && (
              <Notice tone="warning">
                还没有打印、导出或复制。关掉后这些激活码只能重发（旧码作废）
              </Notice>
            )}
            {single ? (
              <div className="flex flex-col gap-3 rounded-card border border-line-hairline bg-surface-page p-6">
                <p className="text-small text-text-muted">{single.slotName}</p>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span
                    data-testid="activation-code"
                    className="font-mono text-display font-medium text-accent-primary tabular-nums"
                  >
                    {formatCode(single.code)}
                  </span>
                  <Button
                    variant="secondary"
                    leading={
                      copied === single.slotId ? (
                        <Check {...icon} aria-hidden />
                      ) : (
                        <Copy {...icon} aria-hidden />
                      )
                    }
                    onClick={() => copy(formatCode(single.code), single.slotId)}
                  >
                    {copied === single.slotId ? '已复制' : '复制'}
                  </Button>
                </div>
                <p className="text-small text-text-muted">
                  有效期至{' '}
                  <span className="font-mono tabular-nums">{formatDate(single.expiresAt)}</span> ·
                  只能激活一台终端
                </p>
              </div>
            ) : (
              <ul
                aria-label="激活码"
                className="flex max-h-(--zj-layout-sheet) flex-col overflow-y-auto rounded-card border border-line-hairline [&>*+*]:border-t [&>*+*]:border-line-hairline"
              >
                {codes.map((c) => (
                  <li key={c.slotId} className="flex items-center justify-between gap-3 px-4 py-2">
                    <span className="min-w-0 truncate text-small">{c.slotName}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span
                        data-testid="activation-code"
                        className="font-mono text-body tabular-nums"
                      >
                        {formatCode(c.code)}
                      </span>
                      <IconButton
                        label={`复制「${c.slotName}」的激活码`}
                        size="sm"
                        onClick={() => copy(formatCode(c.code), c.slotId)}
                      >
                        {copied === c.slotId ? (
                          <Check {...icon} aria-hidden />
                        ) : (
                          <Copy {...icon} aria-hidden />
                        )}
                      </IconButton>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-small text-text-muted">
              终端开机后点「使用激活码」输入即可；也可以在终端屏幕上看设备码，到这里「认领设备码」
            </p>
          </div>
        )}
      </Dialog>
      {portal}
    </>
  )
}
