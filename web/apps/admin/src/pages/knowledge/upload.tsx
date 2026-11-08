import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button, EmptyState, Field, Input, icon, Notice, useToast } from '@zhijing/ui'
import { FileText, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { api } from '../../api/client.ts'
import { toUserMessage } from '../states.tsx'
import { langLabel } from './shared.tsx'

type Preview = Awaited<ReturnType<typeof api.knowledge.previewDocument>>

const FORMAT_LABEL: Record<Preview['format'], string> = {
  txt: '纯文本',
  md: 'Markdown',
  docx: 'Word',
  pdf: 'PDF',
}

/**
 * 上传文档：选文件 → 抽文字、按标题与段落切块预览（不入库）→ 确认入库。
 * 扫描件 PDF 没有文字层时预览里会提示先做文字识别。
 */
export function UploadView({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [title, setTitle] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const qc = useQueryClient()
  const { toast } = useToast()

  const analyze = useMutation({
    mutationFn: (f: File) => api.knowledge.previewDocument({ projectId, file: f }),
    onSuccess: (p) => setPreview(p),
    onError: (e) => {
      setPreview(null)
      toast({ tone: 'danger', title: '读不了这个文档', description: toUserMessage(e) })
    },
  })
  const save = useMutation({
    mutationFn: () =>
      api.knowledge.uploadDocument({
        projectId,
        file: file as File,
        ...(title.trim() ? { title: title.trim() } : {}),
      }),
    onSuccess: async (entry) => {
      await qc.invalidateQueries({ queryKey: ['knowledge', projectId] })
      toast({
        title: `已入库：${entry.title}`,
        description: `${entry.chunkCount} 块，马上可以检索`,
      })
      onDone()
    },
    onError: (e) => toast({ tone: 'danger', title: '入库没完成', description: toUserMessage(e) }),
  })

  const pick = (f: File | undefined) => {
    if (!f) return
    setFile(f)
    setTitle(f.name.replace(/\.[^.]+$/, ''))
    analyze.mutate(f)
  }

  return (
    <div className="flex flex-col gap-4">
      <input
        ref={input}
        type="file"
        accept=".txt,.md,.markdown,.docx,.pdf,text/plain,text/markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="sr-only"
        aria-label="选择文档"
        onChange={(e) => pick(e.target.files?.[0])}
      />
      {!file ? (
        <EmptyState
          icon={<FileText {...icon} aria-hidden />}
          title="上传文档到知识库"
          description="支持 txt、md、docx、pdf（带文字层），单个不超过 20 MB。先看切块预览，确认后再入库"
          action={
            <Button
              variant="primary"
              leading={<Upload className="size-4" aria-hidden />}
              onClick={() => input.current?.click()}
            >
              选择文档
            </Button>
          }
        />
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3 rounded-card border border-line-hairline bg-surface-card p-4">
            <Field label="条目标题" className="min-w-0 flex-1">
              <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
            </Field>
            <Button variant="secondary" onClick={() => input.current?.click()}>
              换一个文件
            </Button>
            <Button
              variant="primary"
              disabled={!preview || preview.chunks.length === 0}
              loading={save.isPending}
              onClick={() => save.mutate()}
            >
              {preview ? `入库 ${preview.chunks.length} 块` : '入库'}
            </Button>
          </div>
          {analyze.isPending && <p className="text-small text-text-muted">正在抽取文字并切块</p>}
          {preview && (
            <section aria-label="切块预览" className="flex flex-col gap-3">
              <p className="text-small text-text-muted" data-testid="knowledge-preview-summary">
                {preview.name} · {FORMAT_LABEL[preview.format]} ·{' '}
                <span className="font-mono tabular-nums">{preview.chars}</span> 字 · 切成{' '}
                <span className="font-mono tabular-nums">{preview.chunks.length}</span> 块
              </p>
              {preview.warnings.map((w) => (
                <Notice key={w} tone="warning">
                  {w}
                </Notice>
              ))}
              <ol aria-label="分块" className="flex flex-col gap-2">
                {preview.chunks.map((c) => (
                  <li
                    key={c.seq}
                    className="flex flex-col gap-1 rounded-card border border-line-hairline bg-surface-card p-3"
                  >
                    <div className="flex items-center gap-2 text-caption text-text-muted">
                      <span className="font-mono tabular-nums">#{c.seq + 1}</span>
                      {c.heading && (
                        <span className="truncate text-text-secondary">{c.heading}</span>
                      )}
                      <span className="ml-auto">{langLabel(c.lang)}</span>
                      <span className="font-mono tabular-nums">{c.chars} 字</span>
                    </div>
                    <p className="whitespace-pre-line text-small text-text-primary">{c.content}</p>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </>
      )}
    </div>
  )
}
