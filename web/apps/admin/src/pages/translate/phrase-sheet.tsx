import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { Phrasebook } from '@zhijing/contract'
import { PHRASE_TEXT_MAX } from '@zhijing/contract'
import { Button, Field, Input, Select, Sheet, Switch, Textarea, useToast } from '@zhijing/ui'
import { AudioLines, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../api/client.ts'
import { toUserMessage } from '../states.tsx'
import {
  AudioState,
  categoryName,
  langShort,
  type Preview,
  PreviewButton,
  phrasebookKey,
  phraseTitle,
} from './shared.tsx'

const KEY_RE = /^[a-z][a-z0-9_]{0,31}$/

/**
 * 编辑抽屉（PC / 平板右侧，手机底部）：分类、意图键、启用，及每个启用语种的文字与试听。
 * 改了文字的语种音频转为过期，不自动重合成；抽屉里可以只为这一条生成音频。
 */
export function PhraseSheet({
  projectId,
  book,
  phraseId,
  defaultCategoryId,
  canEdit,
  preview,
  onClose,
}: {
  projectId: string
  book: Phrasebook
  /** null = 新建 */
  phraseId: string | null
  defaultCategoryId: string | undefined
  canEdit: boolean
  preview: Preview
  onClose: () => void
}) {
  const phrase = phraseId ? book.phrases.find((p) => p.id === phraseId) : undefined
  const defaultLang = book.languages[0] ?? 'zh-Hans'
  const initial = useMemo(
    () => ({
      categoryId: phrase?.categoryId ?? defaultCategoryId ?? book.categories[0]?.id ?? '',
      intent: phrase?.intent ?? '',
      enabled: phrase?.enabled ?? true,
      texts: Object.fromEntries(
        book.languages.map((l) => [l, phrase?.texts.find((t) => t.lang === l)?.text ?? '']),
      ) as Record<string, string>,
    }),
    [phrase, defaultCategoryId, book.categories, book.languages],
  )
  const [draft, setDraft] = useState(initial)
  const [savedNote, setSavedNote] = useState<string | null>(null)
  // 版本变了（保存成功、别处改过）才重置草稿；音频状态轮询不打断正在输入的文字
  useEffect(() => setDraft(initial), [phrase?.id, phrase?.version])

  const qc = useQueryClient()
  const { toast } = useToast()
  const changedLangs = book.languages.filter((l) => draft.texts[l] !== initial.texts[l])
  const dirty =
    changedLangs.length > 0 ||
    draft.categoryId !== initial.categoryId ||
    draft.intent !== initial.intent ||
    draft.enabled !== initial.enabled
  useEffect(() => {
    if (dirty) setSavedNote(null)
  }, [dirty])
  const keyOk = KEY_RE.test(draft.intent)
  const tooLong = book.languages.some((l) => (draft.texts[l] ?? '').length > PHRASE_TEXT_MAX)

  const save = useMutation({
    mutationFn: () =>
      api.phrasebook.savePhrase({
        projectId,
        ...(phrase ? { id: phrase.id, expectedVersion: phrase.version } : {}),
        categoryId: draft.categoryId,
        intent: draft.intent,
        enabled: draft.enabled,
        texts: (phrase ? changedLangs : book.languages.filter((l) => draft.texts[l]?.trim())).map(
          (lang) => ({ lang, text: (draft.texts[lang] ?? '').trim() }),
        ),
      }),
    onSuccess: async (saved) => {
      await qc.invalidateQueries({ queryKey: phrasebookKey(projectId) })
      const hadAudio = phrase?.texts.some(
        (t) => changedLangs.includes(t.lang) && t.audio.state === 'ready',
      )
      if (!phrase || saved.id !== phrase.id) {
        toast({ title: '已新建短语', description: '生成音频后终端才能朗读' })
        onClose()
        return
      }
      // 修改：结果写在抽屉底部，不弹通知（通知会盖住底部按钮，连续改几处时挡手）
      setSavedNote(hadAudio ? '已保存，改过文字的语种音频已过期' : '已保存')
    },
    onError: (e) => toast({ tone: 'danger', title: '没保存成功', description: toUserMessage(e) }),
  })
  const remove = useMutation({
    mutationFn: () => api.phrasebook.removePhrase({ id: phrase?.id as string }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: phrasebookKey(projectId) })
      toast({ title: '已删除短语', description: '下次发布起不再下发到终端' })
      onClose()
    },
    onError: (e) => toast({ tone: 'danger', title: '没删除成功', description: toUserMessage(e) }),
  })
  const generate = useMutation({
    mutationFn: () =>
      api.phrasebook.generateAudio({ projectId, phraseIds: [phrase?.id as string] }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: phrasebookKey(projectId) })
      if (r.outcome === 'unconfigured')
        toast({
          title: '还没有可用的语音提供方',
          description: '在「内容 → 讲解语音」里配置后再生成',
        })
      else if (r.outcome === 'nothing') toast({ title: '这一条的音频都是最新的' })
      else
        toast({
          title: `已排队 ${r.queued} 段音频`,
          description: r.reused ? `复用 ${r.reused} 段` : undefined,
        })
    },
    onError: (e) => toast({ tone: 'danger', title: '没开始生成', description: toUserMessage(e) }),
  })
  const needsAudio = phrase?.texts.some(
    (t) =>
      t.text &&
      (t.audio.state === 'none' || t.audio.state === 'stale' || t.audio.state === 'failed'),
  )

  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={phrase ? phraseTitle(phrase, defaultLang) : '新建短语'}
      description={
        phrase ? <span className="font-mono">{phrase.intent}</span> : '游客与工作人员常说的一句话'
      }
      footer={
        <div className="flex items-center justify-between gap-2">
          {phrase && canEdit ? (
            <Button
              variant="ghost"
              size="sm"
              leading={<Trash2 className="size-4" aria-hidden />}
              loading={remove.isPending}
              onClick={() => remove.mutate()}
            >
              删除
            </Button>
          ) : (
            <span />
          )}
          <span className="ml-auto text-caption text-text-muted" aria-live="polite">
            {savedNote}
          </span>
          {canEdit && (
            <Button
              variant="primary"
              disabled={!dirty || !keyOk || tooLong || !draft.categoryId}
              loading={save.isPending}
              onClick={() => save.mutate()}
            >
              {phrase ? '保存' : '新建'}
            </Button>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2">
          <Field label="分类">
            <Select
              options={book.categories.map((c) => ({
                value: c.id,
                label: categoryName(c, defaultLang),
              }))}
              value={draft.categoryId}
              onValueChange={(v) => setDraft({ ...draft, categoryId: v })}
              disabled={!canEdit}
            />
          </Field>
          <Field
            label="意图键"
            hint={keyOk || !draft.intent ? '英文小写，终端按它对应短语' : undefined}
            error={
              draft.intent && !keyOk ? '字母开头，只用小写字母、数字、下划线，≤ 32 位' : undefined
            }
          >
            <Input
              value={draft.intent}
              className="font-mono"
              placeholder="toilet"
              disabled={!canEdit}
              onChange={(e) => setDraft({ ...draft, intent: e.target.value.trim() })}
            />
          </Field>
        </div>
        <Switch
          label="在终端显示"
          description="停用后保留文字与音频，下次发布起不再下发"
          checked={draft.enabled}
          disabled={!canEdit}
          onCheckedChange={(v) => setDraft({ ...draft, enabled: v })}
        />
        {book.languages.map((lang) => {
          const t = phrase?.texts.find((x) => x.lang === lang)
          const value = draft.texts[lang] ?? ''
          const changed = phrase && value !== initial.texts[lang]
          return (
            <section key={lang} aria-label={langShort(lang)} className="flex flex-col gap-2">
              <Field
                label={
                  <span className="flex w-full items-center justify-between gap-2">
                    <span>
                      {langShort(lang)}
                      {lang === defaultLang && (
                        <span className="ml-2 text-caption text-text-muted">默认语种</span>
                      )}
                    </span>
                    <span className="flex items-center gap-1">
                      {changed ? (
                        <span className="text-caption text-status-warning">保存后音频过期</span>
                      ) : t?.text ? (
                        <AudioState state={t.audio.state} />
                      ) : null}
                      {phrase && <PreviewButton preview={preview} phrase={phrase} lang={lang} />}
                    </span>
                  </span>
                }
                error={value.length > PHRASE_TEXT_MAX ? `最多 ${PHRASE_TEXT_MAX} 字` : undefined}
              >
                <Textarea
                  rows={2}
                  value={value}
                  disabled={!canEdit}
                  placeholder={
                    lang === defaultLang ? '请问洗手间在哪里？' : '留空表示这一语种不显示'
                  }
                  onChange={(e) =>
                    setDraft({ ...draft, texts: { ...draft.texts, [lang]: e.target.value } })
                  }
                />
              </Field>
            </section>
          )
        })}
        {phrase && canEdit && needsAudio && (
          <Button
            variant="secondary"
            size="sm"
            className="self-start"
            leading={<AudioLines className="size-4" aria-hidden />}
            disabled={dirty || !book.provider}
            loading={generate.isPending}
            onClick={() => generate.mutate()}
          >
            只生成这一条的音频
          </Button>
        )}
      </div>
    </Sheet>
  )
}
