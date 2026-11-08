import { useQueryClient } from '@tanstack/react-query'
import type { ContentRow, PoiText, ProjectLanguage } from '@zhijing/contract'
import { groupByLang, languageNameZh, type MixedSegment, splitMixedText } from '@zhijing/core'
import {
  Button,
  cx,
  Dialog,
  Input,
  Notice,
  RadioGroup,
  Select,
  Sheet,
  Textarea,
  useToast,
} from '@zhijing/ui'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../api/client.ts'
import { toUserMessage } from '../states.tsx'

type Field = 'summary' | 'body' | 'script'
type Fields = Pick<PoiText, 'title' | 'summary' | 'body' | 'script'>
const SKIP = '__skip'

const FIELD_OPTIONS = [
  { value: 'body', label: '正文', description: '详情页上的完整介绍' },
  { value: 'script', label: '讲解稿', description: '朗读生成语音用' },
  { value: 'summary', label: '简介', description: '列表与卡片上的一两句' },
] as const

async function saveFields(
  poiId: string,
  lang: string,
  fields: Partial<Fields>,
  current: PoiText | null | undefined,
) {
  return api.poiText.upsert({
    poiId,
    lang,
    ...fields,
    ...(current ? { expectedVersion: current.version } : {}),
  })
}

/**
 * 整段粘贴：把一长串中英韩混在一起的介绍粘进来，按语言自动拆到各语种（规则见 core splitMixedText）。
 * 预览里每段都能改归属；判不准的标出来请人确认；确认后写进选定的字段。
 */
export function PasteSplitSheet({
  poiId,
  row,
  languages,
  open,
  onOpenChange,
}: {
  poiId: string
  row: ContentRow
  languages: readonly ProjectLanguage[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const [field, setField] = useState<Field>('body')
  const [segments, setSegments] = useState<MixedSegment[]>([])
  const [busy, setBusy] = useState(false)
  const enabled = useMemo(() => languages.map((l) => l.lang), [languages])
  useEffect(() => {
    if (!open) {
      setText('')
      setSegments([])
    }
  }, [open])
  useEffect(() => {
    const t = setTimeout(() => {
      const split = splitMixedText(text, enabled)
      // 识别出项目没启用的语种：默认不要这段，等人决定
      setSegments(
        split.segments.map((s) =>
          s.lang && !enabled.includes(s.lang) ? { ...s, needsReview: true } : s,
        ),
      )
    }, 250)
    return () => clearTimeout(t)
  }, [text, enabled])

  const usable = segments.map((s) => ({
    ...s,
    lang: s.lang && enabled.includes(s.lang) ? s.lang : null,
  }))
  const grouped = groupByLang(usable)
  const langsOut = Object.keys(grouped)
  const replacing = langsOut.filter((l) => (row.cells[l]?.text?.[field] ?? '').trim())
  const review = segments.filter((s) => s.needsReview).length

  const apply = async () => {
    setBusy(true)
    const failed: string[] = []
    for (const lang of langsOut) {
      try {
        await saveFields(poiId, lang, { [field]: grouped[lang] }, row.cells[lang]?.text)
      } catch (e) {
        failed.push(`${languageNameZh(lang)}：${toUserMessage(e)}`)
      }
    }
    setBusy(false)
    await qc.invalidateQueries({ queryKey: ['content'] })
    if (failed.length)
      toast({ tone: 'danger', title: '有的语种没写进去', description: failed.join('；') })
    else {
      toast({ tone: 'success', title: `已拆到 ${langsOut.length} 种语言` })
      onOpenChange(false)
    }
  }

  const options = [
    ...languages.map((l) => ({ value: l.lang, label: languageNameZh(l.lang) })),
    { value: SKIP, label: '不要这段' },
  ]

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="整段粘贴，自动分语言"
      description="中文、英文、韩文混在一起也行；拆好先看一眼再写入"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            variant="primary"
            disabled={!langsOut.length}
            loading={busy}
            onClick={() => void apply()}
          >
            {langsOut.length ? `写入 ${langsOut.length} 种语言` : '先粘贴介绍'}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4" data-testid="paste-split">
        <Textarea
          aria-label="粘贴混排介绍"
          rows={6}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={
            '把整段介绍粘到这里，例如：\n测试文本：中文介绍……\nTest text: English intro…\n테스트 문장: 한국어 소개…'
          }
        />
        <div className="flex flex-col gap-2">
          <span className="text-small text-text-secondary">写到</span>
          <RadioGroup
            aria-label="写到哪个字段"
            value={field}
            onValueChange={(v) => setField(v as Field)}
            options={FIELD_OPTIONS.map((o) => ({ ...o }))}
          />
        </div>
        {segments.length > 0 && (
          <section aria-label="拆分预览" className="flex flex-col gap-2">
            <h3 className="text-small text-text-secondary">
              拆成 <span className="font-mono tabular-nums">{segments.length}</span> 段
              {review > 0 && (
                <>
                  {' '}
                  · <span className="text-status-warning">{review} 段请确认归属</span>
                </>
              )}
            </h3>
            <ol className="flex flex-col divide-y divide-line-hairline border-y border-line-hairline">
              {segments.map((s, i) => {
                const value = s.lang && enabled.includes(s.lang) ? s.lang : SKIP
                const outside = s.lang && !enabled.includes(s.lang)
                return (
                  <li
                    // 段落按位置标识：改归属不改顺序
                    // biome-ignore lint/suspicious/noArrayIndexKey: 段落没有自己的 ID，顺序固定
                    key={i}
                    data-testid="split-segment"
                    data-lang={value}
                    className={cx(
                      'flex flex-col gap-2 py-3',
                      s.needsReview && 'bg-surface-hover px-2',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-caption text-text-muted">
                        {s.by === 'marker'
                          ? '按标记'
                          : outside
                            ? `像${languageNameZh(s.lang as string)}，项目还没启用这个语种`
                            : s.needsReview
                              ? '判不准，请选'
                              : '自动识别'}
                      </span>
                      <span className="flex shrink-0">
                        <Select
                          size="sm"
                          aria-label={`第 ${i + 1} 段的语种`}
                          options={options}
                          value={value}
                          onValueChange={(v) =>
                            setSegments((prev) =>
                              prev.map((x, j) =>
                                j === i
                                  ? { ...x, lang: v === SKIP ? null : v, needsReview: false }
                                  : x,
                              ),
                            )
                          }
                        />
                      </span>
                    </div>
                    <p className="line-clamp-4 whitespace-pre-wrap text-small text-text-primary">
                      {s.text}
                    </p>
                  </li>
                )
              })}
            </ol>
          </section>
        )}
        {replacing.length > 0 && (
          <Notice tone="warning">
            {replacing.map(languageNameZh).join('、')}已有
            {FIELD_OPTIONS.find((o) => o.value === field)?.label}
            ，写入会替换（修订历史里能找回）
          </Notice>
        )}
      </div>
    </Sheet>
  )
}

/**
 * 多语对照：一屏并排编辑同一点位的所有语种（电脑三列、平板两列、手机一列），长文本可展开。
 * 只保存改过的语种；机器译稿改了仍是机器译稿，要在列表里点「通过」。
 */
export function CompareDialog({
  poiId,
  poiName,
  row,
  languages,
  open,
  onOpenChange,
}: {
  poiId: string
  poiName: string
  row: ContentRow
  languages: readonly ProjectLanguage[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const initial = useMemo(
    () =>
      Object.fromEntries(
        languages.map((l) => {
          const t = row.cells[l.lang]?.text
          return [
            l.lang,
            {
              title: t?.title ?? '',
              summary: t?.summary ?? '',
              body: t?.body ?? '',
              script: t?.script ?? '',
            },
          ]
        }),
      ) as Record<string, Fields>,
    [languages, row],
  )
  const [draft, setDraft] = useState(initial)
  const [expanded, setExpanded] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) setDraft(initial)
  }, [open, initial])
  const changed = languages.filter(
    (l) =>
      draft[l.lang] !== undefined &&
      JSON.stringify(draft[l.lang]) !== JSON.stringify(initial[l.lang]),
  )
  const locked = (lang: string) => row.cells[lang]?.text?.status === 'locked'

  const save = async () => {
    setBusy(true)
    const failed: string[] = []
    for (const l of changed) {
      try {
        await saveFields(poiId, l.lang, draft[l.lang] as Fields, row.cells[l.lang]?.text)
      } catch (e) {
        failed.push(`${languageNameZh(l.lang)}：${toUserMessage(e)}`)
      }
    }
    setBusy(false)
    await qc.invalidateQueries({ queryKey: ['content'] })
    if (failed.length)
      toast({ tone: 'danger', title: '有的语种没保存', description: failed.join('；') })
    else {
      toast({ tone: 'success', title: `已保存 ${changed.length} 种语言` })
      onOpenChange(false)
    }
  }
  const set = (lang: string, key: keyof Fields, value: string) =>
    setDraft((d) => ({ ...d, [lang]: { ...((d[lang] ?? initial[lang]) as Fields), [key]: value } }))

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      width="wide"
      dismissible={!changed.length}
      title={`多语对照 · ${poiName}`}
      description="同一个点位的所有语言并排改，改完一起保存"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <Button variant="ghost" size="sm" onClick={() => setExpanded((v) => !v)}>
            {expanded ? '收起长文' : '展开长文'}
          </Button>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={!changed.length}
              loading={busy}
              onClick={() => void save()}
            >
              {changed.length ? `保存 ${changed.length} 种语言` : '没有改动'}
            </Button>
          </div>
        </div>
      }
    >
      <div
        className="grid max-h-(--zj-layout-dialog) grid-cols-1 gap-4 overflow-auto tablet:grid-cols-2 desktop:grid-cols-3"
        data-testid="compare-grid"
      >
        {languages.map((l) => {
          // 对话框关着时也会渲染这里：刚启用的语种还没进草稿，先用它的原文（空）
          const d = (draft[l.lang] ?? initial[l.lang]) as Fields
          const off = locked(l.lang)
          return (
            <section
              key={l.lang}
              aria-label={languageNameZh(l.lang)}
              className="flex min-w-0 flex-col gap-2 rounded-card border border-line-hairline p-3"
            >
              <h3 className="flex items-center justify-between text-small text-text-primary">
                {languageNameZh(l.lang)}
                <span className="text-caption text-text-muted">
                  {off ? '已锁定' : l.isDefault ? '默认语种' : row.cells[l.lang]?.text ? '' : '缺'}
                </span>
              </h3>
              <Input
                aria-label={`${languageNameZh(l.lang)}标题`}
                placeholder="标题"
                value={d.title}
                disabled={off}
                onChange={(e) => set(l.lang, 'title', e.target.value)}
              />
              <Textarea
                aria-label={`${languageNameZh(l.lang)}简介`}
                placeholder="简介"
                rows={2}
                value={d.summary}
                disabled={off}
                onChange={(e) => set(l.lang, 'summary', e.target.value)}
              />
              <Textarea
                aria-label={`${languageNameZh(l.lang)}正文`}
                placeholder="正文"
                rows={expanded ? 14 : 5}
                value={d.body}
                disabled={off}
                onChange={(e) => set(l.lang, 'body', e.target.value)}
              />
              <Textarea
                aria-label={`${languageNameZh(l.lang)}讲解稿`}
                placeholder="讲解稿（留空时朗读正文）"
                rows={expanded ? 10 : 3}
                value={d.script}
                disabled={off}
                onChange={(e) => set(l.lang, 'script', e.target.value)}
              />
            </section>
          )
        })}
      </div>
    </Dialog>
  )
}

/** 补全缺的语种：有机器翻译就从默认语种译出草稿（机器译稿待审），没有就提示并标缺 */
export function useFillMissing(projectId: string, poiId: string) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const run = async (missing: readonly string[]) => {
    setBusy(true)
    try {
      const status = await api.poiText.mtStatus({})
      if (!status.configured) {
        toast({
          title: '还没接机器翻译',
          description: `缺的 ${missing.length} 种语言已标「缺」：可以整段粘贴、多语对照里填，或在内容页导出翻译工作表`,
        })
        return
      }
      let drafted = 0
      for (const lang of missing) {
        const r = await api.poiText.machineTranslate({
          projectId,
          targetLang: lang,
          poiIds: [poiId],
        })
        drafted += r.drafted
      }
      await qc.invalidateQueries({ queryKey: ['content'] })
      toast({
        tone: 'success',
        title: drafted ? `已译出 ${drafted} 种语言的草稿` : '没有可译的内容',
        description: drafted ? '机器译稿要看过点「通过」才会发布' : '默认语种先要有介绍',
      })
    } catch (e) {
      toast({ tone: 'danger', title: '没补全', description: toUserMessage(e) })
    } finally {
      setBusy(false)
    }
  }
  return { run, busy }
}
