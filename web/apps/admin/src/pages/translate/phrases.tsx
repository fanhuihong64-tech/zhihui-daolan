import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { Phrase, Phrasebook } from '@zhijing/contract'
import {
  Badge,
  Button,
  cx,
  EmptyState,
  focusRing,
  IconButton,
  icon,
  Notice,
  useToast,
} from '@zhijing/ui'
import { AudioLines, Download, Languages, PackageX, Pencil, Plus } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../api/client.ts'
import { can, useSession } from '../../auth/session.tsx'
import { useCurrentProject } from '../../shell/project.ts'
import { Figure } from '../content/shared.tsx'
import { Page, RequirePermission } from '../page.tsx'
import { LoadError, RowsSkeleton, toUserMessage } from '../states.tsx'
import { PhraseSheet } from './phrase-sheet.tsx'
import {
  AudioState,
  audioTodo,
  categoryName,
  langShort,
  type Preview,
  PreviewButton,
  phrasebookKey,
  phraseTitle,
  usePreview,
} from './shared.tsx'
import { SpeechTranslateSettings, ttsName } from './speech-translate-settings.tsx'

const ALL = '__all__'

/**
 * 实时翻译 → 常用短语（多语言与语音 §6.4）：没有云端、终端也没有本地模型时，游客与工作人员点选短语，
 * 屏幕显示双方语言并播放预生成的译音。这里维护分类、短语与各启用语种文字，导入平台预置，生成音频。
 * 读：ai.livetranslate.use；写与生成：ai.livetranslate.configure；两者都要开通「多语言语音」功能包。
 */
export function PhrasesPage() {
  const session = useSession()
  const { project } = useCurrentProject()
  const enabled = session.features.includes('voice')
  return (
    <Page
      title="常用短语"
      description={project ? `${project.name} · 无模型时终端点选短语朗读译音` : '—'}
    >
      {!enabled ? (
        <EmptyState
          icon={<PackageX {...icon} aria-hidden />}
          title="未开通「多语言语音」功能包"
          description="实时翻译与常用短语属于「多语言语音」功能包，开通后这里可以维护短语并生成译音"
        />
      ) : (
        <RequirePermission permission="ai.livetranslate.use">
          <div className="flex flex-col gap-4 tablet:gap-6">
            {project ? <PhrasebookView projectId={project.id} /> : <RowsSkeleton rows={4} />}
            <SpeechTranslateSettings />
          </div>
        </RequirePermission>
      )}
    </Page>
  )
}

function PhrasebookView({ projectId }: { projectId: string }) {
  const session = useSession()
  const canEdit = can(session, 'ai.livetranslate.configure')
  const qc = useQueryClient()
  const { toast } = useToast()
  const preview = usePreview()
  const [category, setCategory] = useState<string>(ALL)
  const [editing, setEditing] = useState<string | null | undefined>(undefined)
  const book = useQuery({
    queryKey: phrasebookKey(projectId),
    queryFn: () => api.phrasebook.get({ projectId }),
    // 有排队中的音频时每 2 秒刷新一次，全部落定后停
    refetchInterval: (q) => ((q.state.data?.audio.pending ?? 0) > 0 ? 2000 : false),
  })
  const importPresets = useMutation({
    mutationFn: () => api.phrasebook.importPresets({ projectId }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: phrasebookKey(projectId) })
      toast({
        title: r.phrasesCreated ? `已导入 ${r.phrasesCreated} 条预置短语` : '预置短语都已导入过',
        description: [
          r.categoriesCreated ? `新建 ${r.categoriesCreated} 个分类` : null,
          r.skipped ? `跳过已有 ${r.skipped} 条` : null,
          `语种 ${r.langsCovered.map(langShort).join('、')}`,
        ]
          .filter(Boolean)
          .join(' · '),
      })
    },
    onError: (e) => toast({ tone: 'danger', title: '没导入成功', description: toUserMessage(e) }),
  })
  const generate = useMutation({
    mutationFn: () => api.phrasebook.generateAudio({ projectId }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: phrasebookKey(projectId) })
      if (r.outcome === 'unconfigured')
        toast({
          title: '还没有可用的语音提供方',
          description: 'Edge 朗读可用后再生成，状态见「内容 → 讲解语音」',
        })
      else if (r.outcome === 'nothing') toast({ title: '短语音频都是最新的' })
      else
        toast({
          title: `已排队 ${r.queued} 段音频`,
          description: r.reused ? `另有 ${r.reused} 段直接复用已有音频` : '完成后这里会自动刷新',
        })
    },
    onError: (e) => toast({ tone: 'danger', title: '没开始生成', description: toUserMessage(e) }),
  })

  if (book.isError) return <LoadError error={book.error} onRetry={() => void book.refetch()} />
  if (!book.data)
    return (
      <div className="rounded-card border border-line-hairline bg-surface-card">
        <RowsSkeleton rows={5} />
      </div>
    )
  const b = book.data
  const defaultLang = b.languages[0] ?? 'zh-Hans'
  const todo = audioTodo(b)
  // 按分类顺序、再按短语顺序排（与终端上的显示顺序一致）
  const catOrder = new Map(b.categories.map((c, i) => [c.id, i]))
  const visible = b.phrases
    .filter((p) => category === ALL || p.categoryId === category)
    .toSorted(
      (x, y) =>
        (catOrder.get(x.categoryId) ?? 0) - (catOrder.get(y.categoryId) ?? 0) || x.sort - y.sort,
    )
  const selectedCategory = category === ALL ? undefined : category

  const actions = canEdit && (
    <div className="flex flex-wrap gap-2">
      {b.presetsAvailable > 0 && (
        <Button
          variant="secondary"
          leading={<Download className="size-4" aria-hidden />}
          loading={importPresets.isPending}
          onClick={() => importPresets.mutate()}
        >
          导入预置（{b.presetsAvailable} 条）
        </Button>
      )}
      {b.categories.length > 0 && (
        <Button
          variant="secondary"
          leading={<Plus className="size-4" aria-hidden />}
          onClick={() => setEditing(null)}
        >
          新建短语
        </Button>
      )}
      {b.phrases.length > 0 && (
        <Button
          variant="primary"
          leading={<AudioLines className="size-4" aria-hidden />}
          disabled={!b.provider || todo === 0 || b.audio.pending > 0}
          loading={generate.isPending || b.audio.pending > 0}
          onClick={() => generate.mutate()}
        >
          {b.audio.pending
            ? `生成中，还剩 ${b.audio.pending} 段`
            : todo
              ? `生成音频（${todo} 段）`
              : '音频已是最新'}
        </Button>
      )}
    </div>
  )

  if (b.phrases.length === 0)
    return (
      <EmptyState
        icon={<Languages {...icon} aria-hidden />}
        title="还没有常用短语"
        description="导入平台预置的景区常用问答（洗手间、出口、售票处、急救、走失儿童等，中英日韩），之后可以按项目修改与补充"
        action={
          canEdit && b.presetsAvailable > 0 ? (
            <Button
              leading={<Download className="size-4" aria-hidden />}
              loading={importPresets.isPending}
              onClick={() => importPresets.mutate()}
            >
              导入预置（{b.presetsAvailable} 条）
            </Button>
          ) : undefined
        }
      />
    )

  return (
    <div className="flex flex-col gap-4 tablet:gap-6">
      <section
        aria-label="短语概况"
        className="flex flex-col gap-4 rounded-card border border-line-hairline bg-surface-card p-4 tablet:p-6"
      >
        <div className="grid grid-cols-2 gap-4 tablet:grid-cols-4">
          <Figure
            label="短语"
            value={b.phrases.filter((p) => p.enabled).length}
            hint={`${b.categories.length} 个分类`}
          />
          <Figure
            label="语种"
            value={b.languages.length}
            hint={b.languages.map(langShort).join(' · ')}
          />
          <Figure
            label="可播放音频"
            value={
              <>
                <span className="text-accent-primary">{b.audio.ready}</span>
                <span className="text-text-muted"> / {b.audio.texts}</span>
              </>
            }
            hint={b.audio.pending ? `排队中 ${b.audio.pending} 段` : '启用短语 × 语种'}
          />
          <Figure
            label="待处理"
            value={todo + b.audio.missingTexts}
            tone={todo + b.audio.missingTexts ? 'text-status-warning' : undefined}
            hint={
              [
                b.audio.stale ? `过期 ${b.audio.stale}` : null,
                b.audio.failed ? `失败 ${b.audio.failed}` : null,
                b.audio.none ? `未生成 ${b.audio.none}` : null,
                b.audio.missingTexts ? `缺文字 ${b.audio.missingTexts}` : null,
              ]
                .filter(Boolean)
                .join(' · ') || '都已就绪'
            }
          />
        </div>
        <div className="flex flex-col gap-3 border-t border-line-hairline pt-4 desktop:flex-row desktop:items-center desktop:justify-between">
          <p className="text-small text-text-secondary">
            {b.provider ? (
              <>
                生成用 <span className="text-text-primary">{ttsName(b.provider)}</span>
                ，与讲解音频同一条管线，相同文字与音色直接复用
              </>
            ) : (
              '还没有可用的语音提供方，短语文字照常随内容包下发'
            )}
          </p>
          {actions}
        </div>
        {!b.provider && (
          <Notice tone="info">
            在
            <Link
              to="/content"
              search={((prev: Record<string, unknown>) => ({ p: prev.p, tab: 'voice' })) as never}
              className="mx-1 text-accent-secondary underline-offset-4 hover:underline"
            >
              内容 → 讲解语音
            </Link>
            查看 Edge 朗读状态，可用后可以生成短语音频
          </Notice>
        )}
      </section>

      <div className="flex flex-col gap-4 desktop:flex-row desktop:items-start desktop:gap-6">
        <CategoryNav book={b} value={category} onChange={setCategory} defaultLang={defaultLang} />
        <section
          aria-label="短语列表"
          className="min-w-0 flex-1 rounded-card border border-line-hairline bg-surface-card"
        >
          {visible.length === 0 ? (
            <p className="px-4 py-8 text-center text-small text-text-muted tablet:px-6">
              这个分类里还没有短语
            </p>
          ) : (
            <ul className="flex flex-col">
              {visible.map((p) => (
                <PhraseRow
                  key={p.id}
                  phrase={p}
                  book={b}
                  defaultLang={defaultLang}
                  preview={preview}
                  canEdit={canEdit}
                  showCategory={category === ALL}
                  onOpen={() => setEditing(p.id)}
                />
              ))}
            </ul>
          )}
        </section>
      </div>

      {editing !== undefined && (
        <PhraseSheet
          projectId={projectId}
          book={b}
          phraseId={editing}
          defaultCategoryId={selectedCategory}
          canEdit={canEdit}
          preview={preview}
          onClose={() => setEditing(undefined)}
        />
      )}
    </div>
  )
}

/** 分类：PC 左侧竖排；平板与手机一行横向滚动。当前选中用朱砂 */
function CategoryNav({
  book,
  value,
  onChange,
  defaultLang,
}: {
  book: Phrasebook
  value: string
  onChange: (v: string) => void
  defaultLang: string
}) {
  const items = [
    { id: ALL, name: '全部', count: book.phrases.length },
    ...book.categories.map((c) => ({
      id: c.id,
      name: categoryName(c, defaultLang),
      count: c.phraseCount,
    })),
  ]
  return (
    <nav
      aria-label="短语分类"
      className="-mx-4 overflow-x-auto px-4 tablet:-mx-6 tablet:px-6 desktop:mx-0 desktop:w-(--zj-layout-menu) desktop:shrink-0 desktop:overflow-visible desktop:px-0"
    >
      <ul className="flex gap-2 desktop:flex-col desktop:gap-1">
        {items.map((it) => {
          const on = it.id === value
          return (
            <li key={it.id} className="shrink-0">
              <button
                type="button"
                aria-current={on ? 'true' : undefined}
                onClick={() => onChange(it.id)}
                className={cx(
                  focusRing,
                  'flex h-(--zj-control-sm) items-center gap-2 rounded-control border px-3 text-small whitespace-nowrap transition-colors desktop:w-full desktop:justify-between desktop:border-transparent',
                  on
                    ? 'border-accent-primary bg-accent-subtle text-accent-primary desktop:border-transparent'
                    : 'border-line-hairline text-text-secondary hover:bg-surface-hover hover:text-text-primary',
                )}
              >
                <span className="truncate">{it.name}</span>
                <span
                  className={cx(
                    'font-mono text-caption tabular-nums',
                    on ? 'text-accent-primary' : 'text-text-muted',
                  )}
                >
                  {it.count}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/** 一条短语：默认语种文字作标题，其余语种逐行列出，每行有音频状态与试听 */
function PhraseRow({
  phrase,
  book,
  defaultLang,
  preview,
  canEdit,
  showCategory,
  onOpen,
}: {
  phrase: Phrase
  book: Phrasebook
  defaultLang: string
  preview: Preview
  canEdit: boolean
  showCategory: boolean
  onOpen: () => void
}) {
  const cat = book.categories.find((c) => c.id === phrase.categoryId)
  const title = phraseTitle(phrase, defaultLang)
  const defaultText = phrase.texts.find((t) => t.lang === defaultLang)
  return (
    <li
      className="flex flex-col gap-3 border-b border-line-hairline px-4 py-4 last:border-b-0 tablet:px-6"
      data-testid="phrase-row"
      data-intent={phrase.intent}
    >
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span
            className={cx('text-body', phrase.enabled ? 'text-text-primary' : 'text-text-muted')}
          >
            {title}
          </span>
          <span className="flex flex-wrap items-center gap-2 text-caption text-text-muted">
            <span className="font-mono">{phrase.intent}</span>
            {showCategory && cat && <span>{categoryName(cat, defaultLang)}</span>}
            {!phrase.enabled && <Badge>已停用</Badge>}
          </span>
        </div>
        <span className="flex shrink-0 items-center gap-1">
          {defaultText?.text && <AudioState state={defaultText.audio.state} compact />}
          <PreviewButton preview={preview} phrase={phrase} lang={defaultLang} />
        </span>
        <IconButton
          size="sm"
          label={canEdit ? `编辑「${title}」` : `查看「${title}」`}
          onClick={onOpen}
        >
          <Pencil {...icon} aria-hidden />
        </IconButton>
      </div>
      <dl className="flex flex-col gap-1">
        {book.languages.slice(1).map((lang) => {
          const t = phrase.texts.find((x) => x.lang === lang)
          return (
            <div
              key={lang}
              className="flex items-center gap-3 rounded-control py-1 hover:bg-surface-hover tablet:-mx-2 tablet:px-2"
            >
              <dt className="w-12 shrink-0 text-caption text-text-muted tablet:w-16">
                {langShort(lang)}
              </dt>
              <dd
                lang={lang}
                className={cx(
                  'min-w-0 flex-1 text-small break-words',
                  t?.text ? 'text-text-secondary' : 'text-text-muted',
                )}
              >
                {t?.text || '缺文字'}
              </dd>
              <dd className="flex shrink-0 items-center gap-1">
                {t?.text && <AudioState state={t.audio.state} compact />}
                <PreviewButton preview={preview} phrase={phrase} lang={lang} />
                {/* 与标题行的编辑按钮同宽，让试听按钮上下对齐 */}
                <span aria-hidden className="ml-2 size-(--zj-control-sm)" />
              </dd>
            </div>
          )
        })}
      </dl>
    </li>
  )
}
