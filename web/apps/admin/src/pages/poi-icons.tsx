/**
 * 点位图标库独立一页：拖进来多少张就全部入库，名字取文件名，不需要对上任何内置图标位；
 * 可就地改名、替换、删除。内置墨白线性图标只是库里没有自定义图标时的备选，排在这里的后面。
 * 点位编辑里从这一库点选（自定义的排最前），与分类无关。
 */
import { useQueryClient } from '@tanstack/react-query'
import type { PoiIconKey, ProjectPoiIcon } from '@zhijing/contract'
import { POI_ICON_KEYS } from '@zhijing/contract'
import { Input, useToast } from '@zhijing/ui'
import { Check, RotateCcw, Trash2, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { api, assetUrl } from '../api/client.ts'
import { keys, usePoiIcons } from '../api/queries.ts'
import { can, useSession } from '../auth/session.tsx'
import { useCurrentProject } from '../shell/project.ts'
import { IconGlyph } from './space-editor/icon-glyph.tsx'
import { POI_ICON_LABELS } from './space-editor/markers.ts'
import { readZip } from './space-editor/zip.ts'
import { Page } from './page.tsx'
import { LoadError, RowsSkeleton } from './states.tsx'

const icon = { size: 16, strokeWidth: 1.75 } as const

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

export function PoiIconsPage() {
  const session = useSession()
  const canEdit = can(session, 'space.poi.create')
  const { project } = useCurrentProject()
  const projectId = project?.id
  const qc = useQueryClient()
  const { toast } = useToast()
  const icons = usePoiIcons(projectId)
  const input = useRef<HTMLInputElement>(null)
  const replaceInput = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null)
  const [replacing, setReplacing] = useState<PoiIconKey | null>(null)
  const [renaming, setRenaming] = useState<{ key: PoiIconKey; name: string } | null>(null)

  const refresh = () => qc.invalidateQueries({ queryKey: keys.poiIcons(projectId ?? '') })

  const upload = async (files: readonly File[]) => {
    if (!projectId) return
    const list = await expand(files).catch(() => [] as File[])
    if (!list.length) {
      toast({ tone: 'danger', title: '没有找到 SVG 或 PNG 文件' })
      return
    }
    let ok = 0
    setUploading({ done: 0, total: list.length })
    for (const file of list) {
      try {
        await api.poiIcon.upload({ projectId, file })
        ok += 1
      } catch (e) {
        toast({
          tone: 'danger',
          title: `${file.name} 没进库`,
          description: (e as Error).message,
        })
      }
      setUploading((prev) => (prev ? { ...prev, done: prev.done + 1 } : prev))
    }
    setUploading(null)
    await refresh()
    if (ok) toast({ tone: 'success', title: `已入库 ${ok} 个图标` })
  }

  const replace = async (file: File) => {
    if (!projectId || !replacing) return
    try {
      await api.poiIcon.upload({ projectId, file, iconKey: replacing })
      await refresh()
      toast({ tone: 'success', title: '已替换' })
    } catch (e) {
      toast({ tone: 'danger', title: '没替换成', description: (e as Error).message })
    } finally {
      setReplacing(null)
    }
  }

  const rename = async () => {
    if (!projectId || !renaming) return
    try {
      await api.poiIcon.rename({ projectId, iconKey: renaming.key, name: renaming.name.trim() })
      setRenaming(null)
      await refresh()
    } catch (e) {
      toast({ tone: 'danger', title: '没改成', description: (e as Error).message })
    }
  }

  const remove = async (item: ProjectPoiIcon) => {
    if (!projectId) return
    try {
      await api.poiIcon.remove({ projectId, iconKey: item.iconKey })
      await refresh()
      toast({ tone: 'success', title: `已删掉「${item.name}」` })
    } catch (e) {
      toast({ tone: 'danger', title: '没删掉', description: (e as Error).message })
    }
  }

  if (!project) return null
  if (icons.error) return <LoadError error={icons.error} onRetry={() => void icons.refetch()} />

  const items = icons.data ?? []

  return (
    <Page title="点位图标" description={project.name}>
      <div className="flex flex-col gap-6">
        {canEdit && (
          <div className="flex flex-col gap-2">
            <input
              ref={input}
              type="file"
              multiple
              accept=".svg,.png,.zip,image/svg+xml,image/png,application/zip"
              className="sr-only"
              aria-label="选择图标文件"
              onChange={(e) => {
                void upload([...(e.target.files ?? [])])
                e.target.value = ''
              }}
            />
            <input
              ref={replaceInput}
              type="file"
              accept=".svg,.png,image/svg+xml,image/png"
              className="sr-only"
              aria-label="替换图标文件"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void replace(file)
                e.target.value = ''
              }}
            />
            <button
              type="button"
              onClick={() => input.current?.click()}
              onDragOver={(e) => {
                e.preventDefault()
                setOver(true)
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => {
                e.preventDefault()
                setOver(false)
                void upload([...e.dataTransfer.files])
              }}
              data-testid="zj-icon-drop"
              className={
                over
                  ? 'flex min-h-32 flex-col items-center justify-center gap-2 rounded-card border-2 border-dashed border-accent-secondary bg-surface-hover px-4 py-8'
                  : 'flex min-h-32 flex-col items-center justify-center gap-2 rounded-card border-2 border-dashed border-line-strong px-4 py-8 transition-colors hover:bg-surface-hover'
              }
            >
              <Upload {...icon} aria-hidden className="text-text-secondary" />
              <span className="text-body font-medium text-text-primary">
                拖图标到这里，或点一下选文件
              </span>
              <span className="text-small text-text-secondary">
                SVG / PNG / zip，几张都行，一次全部入库
              </span>
              {uploading && (
                <span className="font-mono text-small text-text-secondary tabular-nums">
                  {uploading.done}/{uploading.total}
                </span>
              )}
            </button>
          </div>
        )}

        {icons.isPending ? (
          <RowsSkeleton rows={3} />
        ) : items.length === 0 ? (
          <p className="text-body text-text-secondary">库里还没有图标，点位会用下面的内置图标</p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 tablet:grid-cols-3 desktop:grid-cols-4" aria-label="我的图标">
            {items.map((item) => (
              <li
                key={item.iconKey}
                data-testid="zj-icon-item"
                className="flex flex-col gap-2 rounded-card border border-line-hairline bg-surface-card p-3"
              >
                <div className="flex aspect-square items-center justify-center rounded-control bg-surface-raised p-4">
                  <img
                    src={assetUrl(item.asset.assetId)}
                    alt=""
                    className="max-h-full max-w-full object-contain"
                  />
                </div>
                {renaming?.key === item.iconKey ? (
                  <span className="flex items-center gap-1">
                    <Input
                      aria-label="图标名字"
                      autoFocus
                      value={renaming.name}
                      maxLength={60}
                      onChange={(e) => setRenaming({ key: item.iconKey, name: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void rename()
                        if (e.key === 'Escape') setRenaming(null)
                      }}
                    />
                    <button
                      type="button"
                      aria-label="改好"
                      onClick={() => void rename()}
                      className="inline-flex size-9 shrink-0 items-center justify-center rounded-control text-text-primary hover:bg-surface-hover"
                    >
                      <Check {...icon} aria-hidden />
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setRenaming({ key: item.iconKey, name: item.name })}
                    className="truncate text-left text-body text-text-primary"
                  >
                    {item.name}
                  </button>
                )}
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => {
                      setReplacing(item.iconKey)
                      replaceInput.current?.click()
                    }}
                    className="inline-flex min-h-9 items-center gap-1 rounded-round px-2 text-small text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary"
                  >
                    <RotateCcw {...icon} aria-hidden />
                    替换
                  </button>
                  <button
                    type="button"
                    aria-label={`删掉「${item.name}」`}
                    onClick={() => void remove(item)}
                    className="inline-flex size-9 items-center justify-center rounded-control text-text-secondary transition-colors hover:bg-surface-hover hover:text-status-danger"
                  >
                    <Trash2 {...icon} aria-hidden />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        <section className="flex flex-col gap-2" aria-label="内置图标">
          <h2 className="text-body-large font-medium text-text-primary">内置图标</h2>
          <ul className="grid grid-cols-4 gap-2 tablet:grid-cols-6 desktop:grid-cols-8">
            {POI_ICON_KEYS.map((k) => (
              <li
                key={k}
                className="flex flex-col items-center gap-1 rounded-control border border-line-hairline px-2 py-3"
              >
                <IconGlyph name={k} className="size-6 text-text-secondary" builtin />
                <span className="text-caption text-text-secondary">{POI_ICON_LABELS[k]}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Page>
  )
}
