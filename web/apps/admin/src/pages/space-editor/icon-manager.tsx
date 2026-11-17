import { useQueryClient } from '@tanstack/react-query'
import { POI_ICON_KEYS, type PoiIconKey, type ProjectPoiIcon } from '@zhijing/contract'
import { matchIconFile } from '@zhijing/core'
import { Button, cx, icon, Notice, Select, Sheet, useToast } from '@zhijing/ui'
import { RotateCcw, Upload } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, assetUrl } from '../../api/client.ts'
import { keys, usePoiIcons } from '../../api/queries.ts'
import { toUserMessage } from '../states.tsx'
import { IconGlyph } from './icon-glyph.tsx'
import { POI_ICON_LABELS } from './markers.ts'
import { readZip } from './zip.ts'

/** 项目换过的图标 → 地图与图标格用的地址 */
export function iconOverridesOf(items: readonly ProjectPoiIcon[] | undefined) {
  const out: Partial<Record<PoiIconKey, string>> = {}
  for (const i of items ?? []) out[i.iconKey] = assetUrl(i.asset.assetId)
  return out
}

interface Pending {
  id: string
  name: string
  file: File
  preview: string
  iconKey: PoiIconKey | null
  how: 'exact' | 'word' | 'none'
}

const SKIP = '__skip'

async function expand(files: readonly File[]): Promise<File[]> {
  const out: File[] = []
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      for (const e of await readZip(await f.arrayBuffer()))
        if (/\.(svg|png)$/i.test(e.name))
          out.push(
            new File([e.bytes as BlobPart], e.name.split('/').pop() ?? e.name, {
              type: /\.svg$/i.test(e.name) ? 'image/svg+xml' : 'image/png',
            }),
          )
    } else if (/\.(svg|png)$/i.test(f.name)) out.push(f)
  }
  return out
}

/**
 * 点位图标管理：拖进多张 SVG / PNG 或一个 zip，按文件名自动对上图标位（「厕所.svg」「wc.png」→ 厕所），
 * 没对上的列出来点选；也可一键全部恢复内置墨白线性图标。换过的图标在后台地图上按轮廓染成白色，和内置图标同一画法。
 */
export function IconManager({
  projectId,
  open,
  onOpenChange,
}: {
  projectId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const icons = usePoiIcons(projectId)
  const input = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<Pending[]>([])
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const custom = useMemo(
    () => new Map((icons.data ?? []).map((i) => [i.iconKey, i] as const)),
    [icons.data],
  )
  // 预览地址在关掉抽屉（组件卸载）时统一释放
  const previews = useRef<string[]>([])
  useEffect(
    () => () => {
      for (const url of previews.current) URL.revokeObjectURL(url)
    },
    [],
  )
  const refresh = () => qc.invalidateQueries({ queryKey: keys.poiIcons(projectId) })

  const add = async (files: readonly File[]) => {
    try {
      const list = await expand(files)
      if (!list.length) {
        toast({ tone: 'danger', title: '没有找到 SVG 或 PNG 文件' })
        return
      }
      setPending((prev) => [
        ...prev,
        ...list.map((file, i) => {
          const m = matchIconFile(file.name)
          return {
            id: `${Date.now()}-${i}-${file.name}`,
            name: file.name,
            file,
            preview: (() => {
              const url = URL.createObjectURL(file)
              previews.current.push(url)
              return url
            })(),
            iconKey: m.iconKey as PoiIconKey | null,
            how: m.how,
          }
        }),
      ])
    } catch (e) {
      toast({ tone: 'danger', title: '读不了这个文件', description: toUserMessage(e) })
    }
  }

  const ready = pending.filter((p) => p.iconKey)
  // 同一个图标位对上了多张：以最后一张为准，界面上提示
  const dupes = new Set(
    ready.map((p) => p.iconKey).filter((k, i, all) => k && all.indexOf(k) !== i) as PoiIconKey[],
  )

  const importAll = async () => {
    setBusy(true)
    let ok = 0
    const failed: string[] = []
    for (const p of ready) {
      try {
        await api.poiIcon.upload({ projectId, iconKey: p.iconKey as PoiIconKey, file: p.file })
        ok += 1
      } catch (e) {
        failed.push(`${p.name}：${toUserMessage(e)}`)
      }
    }
    setBusy(false)
    await refresh()
    setPending((prev) => prev.filter((p) => !p.iconKey))
    if (ok) toast({ tone: 'success', title: `已换 ${ok} 个图标` })
    if (failed.length)
      toast({ tone: 'danger', title: '有的没换成', description: failed.join('；') })
  }

  const restore = async (keysToRestore: PoiIconKey[]) => {
    setBusy(true)
    try {
      for (const iconKey of keysToRestore) await api.poiIcon.remove({ projectId, iconKey })
      toast({
        tone: 'success',
        title: keysToRestore.length > 1 ? '已全部恢复内置图标' : '已恢复内置图标',
      })
    } catch (e) {
      toast({ tone: 'danger', title: toUserMessage(e) })
    } finally {
      setBusy(false)
      await refresh()
    }
  }

  const options = [
    { value: SKIP, label: '不导入' },
    ...POI_ICON_KEYS.map((k) => ({ value: k, label: POI_ICON_LABELS[k] ?? k })),
  ]

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="点位图标"
      description="换成项目自己的图标：一次拖进多张，按文件名自动对上"
      footer={
        pending.length ? (
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" onClick={() => setPending([])} disabled={busy}>
              清空
            </Button>
            <Button
              variant="primary"
              onClick={() => void importAll()}
              disabled={!ready.length}
              loading={busy}
            >
              {ready.length ? `换上 ${ready.length} 个图标` : '先给文件选图标位'}
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-6" data-testid="icon-manager">
        <input
          ref={input}
          type="file"
          multiple
          accept=".svg,.png,.zip,image/svg+xml,image/png,application/zip"
          className="sr-only"
          aria-label="选择图标文件"
          data-testid="icon-files"
          onChange={(e) => {
            void add([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
        <button
          type="button"
          onClick={() => input.current?.click()}
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            void add([...e.dataTransfer.files])
          }}
          className={cx(
            'flex flex-col items-center gap-2 rounded-control border border-dashed px-4 py-6 text-center transition-colors',
            dragging
              ? 'border-accent-secondary bg-surface-hover'
              : 'border-line-strong hover:bg-surface-hover',
          )}
        >
          <Upload {...icon} aria-hidden className="text-text-secondary" />
          <span className="text-body text-text-primary">拖进 SVG、PNG 或 zip，或点这里选</span>
          <span className="text-caption text-text-muted">
            文件名写图标名就能自动对上，如「厕所.svg」「停车场.png」「parking.svg」
          </span>
        </button>

        {pending.length > 0 && (
          <section aria-label="待导入" className="flex flex-col gap-2">
            <h3 className="text-small text-text-secondary">
              待导入 <span className="font-mono tabular-nums">{pending.length}</span> 个
              {pending.some((p) => !p.iconKey) && ' · 没对上的请选一下'}
            </h3>
            <ul className="flex flex-col divide-y divide-line-hairline border-y border-line-hairline">
              {pending.map((p) => (
                <li key={p.id} className="flex items-center gap-3 py-2" data-testid="icon-pending">
                  <img src={p.preview} alt="" className="size-8 shrink-0 object-contain" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-small text-text-primary">{p.name}</span>
                    <span
                      className={cx(
                        'text-caption',
                        p.iconKey ? 'text-text-muted' : 'text-status-warning',
                      )}
                    >
                      {p.how === 'none'
                        ? '没对上，请选图标位'
                        : p.iconKey && dupes.has(p.iconKey)
                          ? '和别的文件对上了同一个图标位，以最后一个为准'
                          : '按文件名对上'}
                    </span>
                  </span>
                  <span className="flex shrink-0">
                    <Select
                      size="sm"
                      aria-label={`${p.name}用作`}
                      options={options}
                      value={p.iconKey ?? SKIP}
                      onValueChange={(v) =>
                        setPending((prev) =>
                          prev.map((x) =>
                            x.id === p.id
                              ? { ...x, iconKey: v === SKIP ? null : (v as PoiIconKey) }
                              : x,
                          ),
                        )
                      }
                    />
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-label="图标位" className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-small text-text-secondary">
              {custom.size ? (
                <>
                  已换 <span className="font-mono tabular-nums">{custom.size}</span> 个，其余用内置
                </>
              ) : (
                '全部用内置墨白线性图标'
              )}
            </h3>
            {custom.size > 0 && (
              <Button
                size="sm"
                variant="ghost"
                leading={<RotateCcw {...icon} aria-hidden />}
                disabled={busy}
                onClick={() => void restore([...custom.keys()])}
              >
                全部用内置
              </Button>
            )}
          </div>
          {icons.isError && <Notice tone="danger">{toUserMessage(icons.error)}</Notice>}
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4" data-testid="icon-slots">
            {POI_ICON_KEYS.map((k) => {
              const c = custom.get(k)
              return (
                <li
                  key={k}
                  data-icon-slot={k}
                  data-custom={c ? 'true' : 'false'}
                  className="flex flex-col items-center gap-1 rounded-control border border-line-hairline px-2 py-3"
                >
                  <IconGlyph name={k} className="size-6 text-text-primary" />
                  <span className="text-caption text-text-primary">{POI_ICON_LABELS[k]}</span>
                  {c ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void restore([k])}
                      className="max-w-full truncate text-caption text-text-secondary underline-offset-2 hover:text-text-primary hover:underline"
                      title={`${c.fileName}，点一下恢复内置`}
                    >
                      恢复内置
                    </button>
                  ) : (
                    <span className="text-caption text-text-muted">内置</span>
                  )}
                </li>
              )
            })}
          </ul>
          <p className="text-caption text-text-muted">
            内置图标是知径自绘的墨白线性图标，随产品授权使用。换上的图标在地图上统一染成白色线条，彩色图也会按轮廓显示；SVG
            里不能有脚本或外链，PNG 至少 48×48。
          </p>
        </section>
      </div>
    </Sheet>
  )
}
