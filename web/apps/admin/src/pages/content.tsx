import { useNavigate, useSearch } from '@tanstack/react-router'
import { Languages } from 'lucide-react'
import { useState } from 'react'
import { useSpaces } from '../api/queries.ts'
import { can, useSession } from '../auth/session.tsx'
import { ObjButton } from '../objects/components.tsx'
import { ObjectTabs } from '../objects/tabs.tsx'
import { useCurrentProject } from '../shell/project.ts'
import { ImportWizard } from './content/import-wizard.tsx'
import { ProjectLanguagesSheet } from './content/languages-sheet.tsx'
import { ContentMatrixView, useContentMatrix } from './content/matrix.tsx'
import { MediaLibraryView } from './content/media-library.tsx'
import { TypeNamesBlock } from './content/type-names.tsx'
import { VoicePanel } from './content/voice-panel.tsx'
import { Page, RequirePermission } from './page.tsx'
import { RowsSkeleton } from './states.tsx'
import { parseTodo, TODO_FILTER_LABEL } from './todo-filter.ts'

type Tab = 'texts' | 'import' | 'voice' | 'media'

/**
 * 内容（M2 I4）：多语言内容表（点位 × 语种）、导入介绍表向导、语音面板、媒体库。
 * 地址参数：?tab=texts|import|voice|media，?lang= 语音面板预选语种（⌘K「给韶山生成日语语音」）。
 */
export function ContentPage() {
  const { project } = useCurrentProject()
  const session = useSession()
  const search = useSearch({ strict: false }) as { tab?: string; lang?: string; todo?: string }
  const navigate = useNavigate()
  // 待办条跳过来时按行过滤（R02）：讲解未生成 / 没英文，只在内容表这一页生效
  const todo = parseTodo(search.todo)
  const todoFilter = todo === 'audio' || todo === 'en' ? todo : null
  const clearTodo = () =>
    void navigate({
      to: '/content',
      search: ((prev: Record<string, unknown>) => ({ ...prev, todo: undefined })) as never,
    })

  const setTab = (next: string) =>
    void navigate({
      to: '/content',
      search: ((prev: Record<string, unknown>) => ({
        p: prev.p,
        tab: next === 'texts' ? undefined : next,
      })) as never,
    })
  const matrix = useContentMatrix(project?.id)
  const [langsOpen, setLangsOpen] = useState(false)
  const spaces = useSpaces(project?.id)
  const languages = matrix.data?.languages ?? []
  const items: { value: Tab; label: string }[] = [
    { value: 'texts' as const, label: '多语言内容' },
    ...(can(session, 'content.translation.import')
      ? [{ value: 'import' as const, label: '导入介绍表' }]
      : []),
    ...(can(session, 'content.voice.read') ? [{ value: 'voice' as const, label: '讲解语音' }] : []),
    ...(can(session, 'media.asset.read') ? [{ value: 'media' as const, label: '媒体库' }] : []),
  ]
  // 没有权限或套餐未开通的分区（如未开通语音），地址里写了也回到内容表
  const tab = (items.find((i) => i.value === search.tab)?.value ?? 'texts') as Tab
  return (
    <Page
      title="内容"
      description={project?.name ?? '—'}
      actions={
        tab === 'texts' ? (
          <div className="zj-page__actions">
            {can(session, 'project.language.update') && project && (
              <ObjButton variant="secondary" onPress={() => setLangsOpen(true)}>
                <Languages className="size-4" aria-hidden />
                项目语种
              </ObjButton>
            )}
          </div>
        ) : undefined
      }
    >
      {project && (
        <ProjectLanguagesSheet
          projectId={project.id}
          open={langsOpen}
          onOpenChange={setLangsOpen}
        />
      )}
      <RequirePermission permission="content.translation.read">
        <ObjectTabs label="内容分区" items={items} value={tab} onValueChange={setTab} />
        {!project ? (
          <RowsSkeleton rows={4} />
        ) : tab === 'import' ? (
          matrix.data ? (
            <ImportWizard
              projectId={project.id}
              languages={languages.filter((l) => l.enabled)}
              spaces={(spaces.data ?? []).map((s) => ({ id: s.id, name: s.name.zh }))}
              onDone={() => setTab('texts')}
              onVoice={can(session, 'content.voice.read') ? () => setTab('voice') : undefined}
            />
          ) : (
            <RowsSkeleton rows={4} />
          )
        ) : tab === 'voice' ? (
          <VoicePanel
            projectId={project.id}
            languages={languages}
            initialLang={search.lang}
            onImport={() => setTab('import')}
          />
        ) : tab === 'media' ? (
          <MediaLibraryView projectId={project.id} />
        ) : (
          <div className="flex flex-col gap-4">
            {todoFilter && (
              <div className="zj-todo-note">
                <span>{TODO_FILTER_LABEL[todoFilter]}</span>
                <ObjButton variant="secondary" size="sm" onPress={clearTodo}>
                  看全部
                </ObjButton>
              </div>
            )}
            <ContentMatrixView
              projectId={project.id}
              onImport={() => setTab('import')}
              todo={todoFilter}
            />
            {matrix.data && (
              <TypeNamesBlock
                projectId={project.id}
                languages={matrix.data.languages}
                canEdit={can(session, 'space.poi.create')}
                canAddLanguage={can(session, 'project.language.update')}
                onAddLanguage={() => setLangsOpen(true)}
              />
            )}
          </div>
        )}
      </RequirePermission>
    </Page>
  )
}
