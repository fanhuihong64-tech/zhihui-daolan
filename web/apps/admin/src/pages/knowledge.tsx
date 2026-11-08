import { useNavigate, useSearch } from '@tanstack/react-router'
import { Button, Tabs } from '@zhijing/ui'
import { FileUp, Plus } from 'lucide-react'
import { useState } from 'react'
import { can, useSession } from '../auth/session.tsx'
import { useCurrentProject } from '../shell/project.ts'
import { AskBench } from './knowledge/ask.tsx'
import { EntriesView, FaqDialog } from './knowledge/entries.tsx'
import { UploadView } from './knowledge/upload.tsx'
import { Page, RequirePermission } from './page.tsx'
import { RowsSkeleton } from './states.tsx'

type Tab = 'entries' | 'upload' | 'ask'

/**
 * 知识库（M2 I5）：条目列表（点位内容同步来的、FAQ、文档）、上传文档切块预览、问答试验台。
 * 地址参数：?tab=entries|upload|ask，?q= 试验台预填问题（⌘K「问：最近的厕所在哪」），?slot= 设备位，?entry= 打开某条。
 */
export function KnowledgePage() {
  const { project } = useCurrentProject()
  const session = useSession()
  const search = useSearch({ strict: false }) as {
    tab?: string
    q?: string
    slot?: string
    entry?: string
  }
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  const manage = can(session, 'content.knowledge.manage')

  const setTab = (next: string) =>
    void navigate({
      to: '/knowledge',
      search: ((prev: Record<string, unknown>) => ({
        p: prev.p,
        tab: next === 'entries' ? undefined : next,
      })) as never,
    })
  const items: { value: Tab; label: string }[] = [
    { value: 'entries', label: '知识条目' },
    ...(manage ? [{ value: 'upload' as const, label: '上传文档' }] : []),
    { value: 'ask', label: '问答试验台' },
  ]
  const tab = (items.find((i) => i.value === search.tab)?.value ?? 'entries') as Tab

  return (
    <Page
      title="知识库"
      description={project?.name ?? '—'}
      actions={
        tab === 'entries' && manage ? (
          <>
            <Button
              variant="secondary"
              leading={<FileUp className="size-4" aria-hidden />}
              onClick={() => setTab('upload')}
            >
              上传文档
            </Button>
            <Button
              variant="primary"
              leading={<Plus className="size-4" aria-hidden />}
              onClick={() => setCreating(true)}
            >
              新建 FAQ
            </Button>
          </>
        ) : undefined
      }
    >
      <RequirePermission permission="content.knowledge.read">
        <Tabs aria-label="知识库分区" items={items} value={tab} onValueChange={setTab} />
        {!project ? (
          <RowsSkeleton rows={4} />
        ) : tab === 'upload' ? (
          <UploadView projectId={project.id} onDone={() => setTab('entries')} />
        ) : tab === 'ask' ? (
          <AskBench projectId={project.id} initialQuestion={search.q} initialSlot={search.slot} />
        ) : (
          <EntriesView projectId={project.id} canManage={manage} initialEntry={search.entry} />
        )}
        {project && creating && (
          <FaqDialog projectId={project.id} entry={null} onClose={() => setCreating(false)} />
        )}
      </RequirePermission>
    </Page>
  )
}
