import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ProjectLanguage } from '@zhijing/contract'
import { LANGUAGE_CATALOG, LANGUAGE_PRESETS, searchLanguages } from '@zhijing/core'
import {
  Button,
  Checkbox,
  cx,
  Input,
  icon,
  Notice,
  Select,
  Sheet,
  Skeleton,
  useToast,
} from '@zhijing/ui'
import { Search, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../api/client.ts'
import { toUserMessage } from '../states.tsx'

const MAX_LANGUAGES = 30

function nameOf(lang: string) {
  const c = LANGUAGE_CATALOG.find((l) => l.lang === lang)
  return c ? c.zhName : lang
}

export function useProjectLanguages(projectId: string) {
  return useQuery({
    queryKey: ['content', 'languages', projectId],
    queryFn: async () => (await api.language.list({ projectId })).items,
  })
}

/**
 * 项目语种：一次勾好整个项目要的语种（常用组合一键、可搜索全部语种），每个点位的「介绍与讲解」自动按这些语种各出一行，
 * 不用逐点逐语种添加。去掉的语种内容保留，只是不再显示、不发布到终端，再勾上就回来。
 */
export function ProjectLanguagesSheet({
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
  const query = useProjectLanguages(projectId)
  const [chosen, setChosen] = useState<string[]>([])
  const [defaultLang, setDefaultLang] = useState('zh-Hans')
  const [q, setQ] = useState('')
  useEffect(() => {
    if (!open || !query.data) return
    setChosen(query.data.filter((l) => l.enabled).map((l) => l.lang))
    setDefaultLang(query.data.find((l) => l.isDefault)?.lang ?? 'zh-Hans')
    setQ('')
  }, [open, query.data])

  const results = useMemo(() => searchLanguages(q), [q])
  const toggle = (lang: string, on: boolean) =>
    setChosen((prev) =>
      on ? [...prev.filter((l) => l !== lang), lang] : prev.filter((l) => l !== lang),
    )

  const save = useMutation({
    mutationFn: () => {
      const existing = query.data ?? []
      const enabled = chosen.includes(defaultLang) ? chosen : [defaultLang, ...chosen]
      const disabled = existing.filter((l) => !enabled.includes(l.lang))
      const items = [
        ...enabled.map((lang) => {
          const was = existing.find((l) => l.lang === lang)
          const endonym = LANGUAGE_CATALOG.find((l) => l.lang === lang)?.endonym ?? lang
          return {
            ...(was ? stripSort(was) : { lang, displayName: endonym }),
            lang,
            enabled: true,
            isDefault: lang === defaultLang,
          }
        }),
        ...disabled.map((l) => ({ ...stripSort(l), enabled: false, isDefault: false })),
      ]
      if (items.length > MAX_LANGUAGES)
        throw new Error(`一个项目最多 ${MAX_LANGUAGES} 种语言（含停用的）`)
      return api.language.update({ projectId, items })
    },
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ['content'] })
      toast({
        tone: 'success',
        title: `已启用 ${r.items.filter((l) => l.enabled).length} 种语言`,
        description: '每个点位的介绍与讲解会按这些语言各出一行',
      })
      onOpenChange(false)
    },
    onError: (e) => toast({ tone: 'danger', title: '没保存', description: toUserMessage(e) }),
  })

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="项目语种"
      description="一次选好，所有点位自动按这些语言各出一行"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            保存 {chosen.length} 种语言
          </Button>
        </div>
      }
    >
      {query.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-(--zj-control-md)" />
          <Skeleton className="h-(--zj-layout-bottom-nav)" />
        </div>
      ) : query.isError ? (
        <Notice tone="danger">{toUserMessage(query.error)}</Notice>
      ) : (
        <div className="flex flex-col gap-6" data-testid="languages-sheet">
          <section aria-label="常用组合" className="flex flex-col gap-2">
            <h3 className="text-small text-text-secondary">常用组合，一键选上</h3>
            <div className="flex flex-wrap gap-2">
              {LANGUAGE_PRESETS.map((p) => {
                const on =
                  p.langs.every((l) => chosen.includes(l)) && chosen.length === p.langs.length
                return (
                  <Button
                    key={p.key}
                    size="sm"
                    variant={on ? 'primary' : 'secondary'}
                    aria-pressed={on}
                    onClick={() => {
                      setChosen([...p.langs])
                      if (!p.langs.includes(defaultLang)) setDefaultLang(p.langs[0] as string)
                    }}
                  >
                    {p.label}
                  </Button>
                )
              })}
            </div>
          </section>

          <section aria-label="已选语种" className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-small text-text-secondary">
                已选 <span className="font-mono tabular-nums">{chosen.length}</span> 种
              </h3>
              <span className="flex items-center gap-2 whitespace-nowrap text-small text-text-secondary">
                默认语种
                <span className="flex shrink-0">
                  <Select
                    size="sm"
                    aria-label="默认语种"
                    value={defaultLang}
                    onValueChange={setDefaultLang}
                    options={chosen.map((l) => ({ value: l, label: nameOf(l) }))}
                  />
                </span>
              </span>
            </div>
            <ul className="flex flex-wrap gap-2" data-testid="chosen-languages">
              {chosen.map((l) => (
                <li
                  key={l}
                  className={cx(
                    'inline-flex h-(--zj-control-sm) items-center gap-1 rounded-round border pr-1 pl-3 text-small',
                    l === defaultLang
                      ? 'border-accent-secondary text-accent-secondary'
                      : 'border-line-hairline text-text-primary',
                  )}
                >
                  {nameOf(l)}
                  {l !== defaultLang && (
                    <button
                      type="button"
                      aria-label={`去掉${nameOf(l)}`}
                      onClick={() => toggle(l, false)}
                      className="inline-flex size-6 items-center justify-center rounded-round text-text-muted hover:bg-surface-hover hover:text-text-primary"
                    >
                      <X {...icon} className="size-3" aria-hidden />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <p className="text-caption text-text-muted">
              默认语种是缺内容时的回退，不能去掉。去掉的语言已写的内容会保留，再选上就回来。
            </p>
          </section>

          <section aria-label="全部语种" className="flex flex-col gap-2">
            <Input
              aria-label="搜索语种"
              placeholder="搜语种：泰、Deutsch、vi……"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              leading={<Search {...icon} aria-hidden />}
            />
            <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
              {results.map((l) => (
                <li key={l.lang}>
                  <Checkbox
                    label={
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span className="shrink-0 whitespace-nowrap">{l.zhName}</span>
                        <span className="truncate text-caption text-text-muted">{l.endonym}</span>
                      </span>
                    }
                    checked={chosen.includes(l.lang)}
                    disabled={l.lang === defaultLang}
                    onCheckedChange={(v) => toggle(l.lang, v === true)}
                  />
                </li>
              ))}
            </ul>
            {!results.length && <p className="text-small text-text-muted">没有找到这个语种</p>}
          </section>
        </div>
      )}
    </Sheet>
  )
}

function stripSort(l: ProjectLanguage) {
  const { sort: _sort, ...rest } = l
  return rest
}
