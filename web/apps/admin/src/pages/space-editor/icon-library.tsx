/**
 * 点位图标库（右栏里的「图标」）：把图片拖进凹槽（或点它挑文件）就入库，名字取文件名；
 * SVG / PNG 原样进，JPG / WebP 在浏览器里转成 PNG 再进，zip 里的图一并展开。
 * 库里的图标和内置图标一起出现在点位编辑的图标格里；图标与分类无关。
 */
import { useQueryClient } from '@tanstack/react-query'
import type { PoiIconKey, ProjectPoiIcon } from '@zhijing/contract'
import { POI_ICON_KEYS } from '@zhijing/contract'
import { useToast } from '@zhijing/ui'
import { ArrowLeft, ImageUp, Trash2 } from 'lucide-react'
import { useCallback, useRef, useState } from 'react'
import { api } from '../../api/client.ts'
import { keys } from '../../api/queries.ts'
import { Slot } from '../../objects/components.tsx'
import { toUserMessage } from '../states.tsx'
import { IconGlyph } from './icon-glyph.tsx'
import { POI_ICON_LABELS } from './markers.ts'
import { readZip } from './zip.ts'

const RASTER = /\.(jpe?g|webp|gif|bmp)$/i

/** 把非 SVG/PNG 的位图画到画布上转成 PNG（最长边 256，至少 48，保持比例） */
async function toPng(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height))
  const w = Math.max(48, Math.round(bitmap.width * scale))
  const h = Math.max(48, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, w, h)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('图片读不出来')
  return new File([blob], file.name.replace(RASTER, '.png'), { type: 'image/png' })
}

/** 拖进来的东西里挑出能入库的图（zip 展开、位图转 PNG） */
export async function iconFilesOf(files: readonly File[]): Promise<File[]> {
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
    else if (RASTER.test(f.name) || /^image\//.test(f.type)) out.push(await toPng(f))
  }
  return out
}

/** 入库：逐个传，传完刷新图标库；返回入库的个数 */
export function useIconUpload(projectId: string) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null)
  const upload = useCallback(
    async (files: readonly File[]) => {
      const list = await iconFilesOf(files).catch(() => [] as File[])
      if (!list.length) {
        toast({ tone: 'danger', title: '没有能用的图片' })
        return 0
      }
      let ok = 0
      setBusy({ done: 0, total: list.length })
      for (const file of list) {
        try {
          await api.poiIcon.upload({ projectId, file })
          ok += 1
        } catch (e) {
          toast({ tone: 'danger', title: `${file.name} 没进库`, description: toUserMessage(e) })
        }
        setBusy((prev) => (prev ? { ...prev, done: prev.done + 1 } : prev))
      }
      setBusy(null)
      await qc.invalidateQueries({ queryKey: keys.poiIcons(projectId) })
      if (ok) toast({ tone: 'success', title: `已入库 ${ok} 个图标` })
      return ok
    },
    [projectId, qc, toast],
  )
  return { upload, busy }
}

/** 一块能拖图进来的凹槽；也能点开挑文件 */
export function IconDropSlot({
  projectId,
  id,
  title,
  className,
  icon,
  meta,
  testId,
  onDone,
}: {
  projectId: string
  id: string
  title: string
  className?: string
  icon?: React.ReactNode
  meta?: React.ReactNode
  testId?: string
  onDone?: (n: number) => void
}) {
  const { upload, busy } = useIconUpload(projectId)
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const run = async (files: File[]) => {
    const n = await upload(files)
    onDone?.(n)
  }
  return (
    <Slot id={id} state={over ? 'over' : undefined} className={className ?? 'zj-sp-start__slot'}>
      <input
        ref={input}
        type="file"
        multiple
        accept=".svg,.png,.jpg,.jpeg,.webp,.zip,image/*"
        className="zj-sp-hidden-input"
        tabIndex={-1}
        data-testid={testId ? `${testId}-file` : undefined}
        onChange={(e) => {
          void run([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
      <button
        type="button"
        className="zj-sp-slotbtn"
        data-testid={testId}
        disabled={Boolean(busy)}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          if (![...e.dataTransfer.types].includes('Files')) return
          e.preventDefault()
          e.stopPropagation()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setOver(false)
          void run([...e.dataTransfer.files])
        }}
      >
        <span className="zj-sp-start__icon">{icon ?? <ImageUp aria-hidden />}</span>
        <span className="zj-sp-start__text">
          {title}
          {busy ? (
            <small>
              {busy.done} / {busy.total}
            </small>
          ) : (
            meta
          )}
        </span>
      </button>
    </Slot>
  )
}

/** 点位编辑里能选的图标：库里的在前，内置的在后 */
export function iconChoices(items: readonly ProjectPoiIcon[] | undefined) {
  const custom = (items ?? []).map((i) => ({ key: i.iconKey, name: i.name || i.fileName }))
  const taken = new Set(custom.map((c) => c.key))
  const builtin = POI_ICON_KEYS.filter((k) => !taken.has(k)).map((k) => ({
    key: k as PoiIconKey,
    name: POI_ICON_LABELS[k] ?? k,
  }))
  return [...custom, ...builtin]
}

export function IconLibrary({
  projectId,
  icons,
  canEdit,
  onBack,
}: {
  projectId: string
  icons: readonly ProjectPoiIcon[]
  canEdit: boolean
  onBack: () => void
}) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const remove = async (item: ProjectPoiIcon) => {
    try {
      await api.poiIcon.remove({ projectId, iconKey: item.iconKey })
      await qc.invalidateQueries({ queryKey: keys.poiIcons(projectId) })
      toast({ tone: 'success', title: `已删掉「${item.name || item.fileName}」` })
    } catch (e) {
      toast({ tone: 'danger', title: '没删掉', description: toUserMessage(e) })
    }
  }
  return (
    <>
      <div className="zj-sp-side__head">
        <div className="zj-sp-title">
          <button
            type="button"
            className="zj-sp-tool"
            aria-label="回到点位列表"
            data-testid="zj-manager-back"
            onClick={onBack}
          >
            <ArrowLeft aria-hidden />
          </button>
          <h2>图标</h2>
          <span className="zj-sp-count">{icons.length}</span>
        </div>
        {canEdit && (
          <IconDropSlot
            projectId={projectId}
            id="poi-icon-library"
            title="拖图片到这里"
            testId="zj-icon-drop"
          />
        )}
      </div>
      <div className="zj-sp-side__scroll">
        <ul className="zj-sp-lib" data-testid="zj-icon-list">
          {icons.map((i) => (
            <li key={i.iconKey} className="zj-sp-lib__item" data-testid="zj-icon-item">
              <IconGlyph name={i.iconKey} className="zj-sp-glyph" />
              <span>{i.name || i.fileName}</span>
              {canEdit && (
                <button
                  type="button"
                  className="zj-sp-del"
                  aria-label={`删掉图标 ${i.name || i.fileName}`}
                  onClick={() => void remove(i)}
                >
                  <Trash2 aria-hidden />
                </button>
              )}
            </li>
          ))}
          {POI_ICON_KEYS.filter((k) => !icons.some((i) => i.iconKey === k)).map((k) => (
            <li key={k} className="zj-sp-lib__item" data-builtin="">
              <IconGlyph name={k as PoiIconKey} className="zj-sp-glyph" />
              <span>{POI_ICON_LABELS[k as PoiIconKey] ?? k}</span>
            </li>
          ))}
        </ul>
      </div>
    </>
  )
}
