import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import type { ProjectProgress, Space } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import { useToast } from '@zhijing/ui'
import { ArrowLeft, ImagePlus, MapPin } from 'lucide-react'
import {
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { authApi } from '../../api/auth-client.ts'
import { api, thumbUrl } from '../../api/client.ts'
import { useDeviceSlots, usePois, useProjectProgress, useSpaces } from '../../api/queries.ts'
import { enterProjectFlow } from '../../auth/access-switch.ts'
import { applySession, sessionKey } from '../../auth/apply-session.ts'
import { useSession } from '../../auth/session.tsx'
import { EmptySlot, Field, ObjButton, Slot, StepDot } from '../../objects/components.tsx'
import { pushRecent, useSwitchProject } from '../../shell/project.ts'
import {
  basemapDone,
  firstPoiDone,
  slotsDone,
  WIZARD_STEPS,
  type WizardStepKey,
  wizardResumeStep,
  wizardTrackLabel,
  wizardTrackStatus,
} from '../overview/start-steps.ts'
import { LoadError, RowsSkeleton } from '../states.tsx'
import './wizard.css'

const glyph = { size: 16, strokeWidth: 1.75 } as const

/* ── 草稿：第 1 步之前名称先存本地，建好项目就清掉 ─────────────── */

const draftKey = (scope: string) => `zj.new-project-draft.${scope}`

function readDraft(scope: string): string {
  try {
    return localStorage.getItem(draftKey(scope)) ?? ''
  } catch {
    return ''
  }
}

function writeDraft(scope: string, name: string) {
  try {
    if (name) localStorage.setItem(draftKey(scope), name)
    else localStorage.removeItem(draftKey(scope))
  } catch {}
}

function clearDraft(scope: string) {
  try {
    localStorage.removeItem(draftKey(scope))
  } catch {}
}

/** 平面图文件名 → 空间名：去掉扩展名与多余的空白 */
export function spaceNameFromFile(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, '').trim()
  return base || '一层'
}

const STAGE_LABEL: Record<string, string> = {
  preparing: '准备图片',
  tiling: '切瓦片',
  packing: '打包',
  storing: '保存',
}

interface Upload {
  progress: number
  label: string
  failed: boolean
}

interface Pin {
  /** 0–1 的底图比例，落库时换成底图像素 */
  x: number
  y: number
}

/**
 * 新建项目向导（/projects/new）：一屏一件事，一条五步轨道。
 * - 第 1 步按下才建项目；之前只有名称存本地草稿。
 * - 项目建好后每一步都落库，随时离开、再进从第一个没做完的步继续（按 project progress 推）。
 * - 跳过不算完成：首页「下一步」会再提。
 */
export function NewProjectWizard() {
  const session = useSession()
  const scope = `${session.user.id}.${session.tenant.id}`
  const search = useSearch({ strict: false }) as { project?: string; name?: string }
  const navigate = useNavigate()
  const client = useQueryClient()
  const { toast } = useToast()
  const switchProject = useSwitchProject(scope)
  const projectId = search.project

  const progress = useProjectProgress(projectId)
  const spaces = useSpaces(projectId)
  const pois = usePois(projectId)
  const slots = useDeviceSlots(projectId)

  // 搜索框「新建项目「X」」用 ?name= 预填；`?project=` 是草稿项目 id，不能混用
  const [name, setName] = useState(() => search.name?.trim() || readDraft(scope))
  const [step, setStep] = useState<WizardStepKey | null>(null)
  const [creating, setCreating] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [spaceName, setSpaceName] = useState('')
  const [upload, setUpload] = useState<Upload | null>(null)
  const [busy, setBusy] = useState(false)
  const [pin, setPin] = useState<Pin | null>(null)
  const [poiName, setPoiName] = useState('')
  const [slotName, setSlotName] = useState('1 号屏')
  const [publishing, setPublishing] = useState(false)
  const entered = useRef<string | null>(null)

  const space = spaces.data?.find((s) => s.basemap) ?? spaces.data?.[0]
  const basemap = space?.basemap
  const current: WizardStepKey = !projectId
    ? 'name'
    : (step ?? (progress.data ? wizardResumeStep(progress.data) : 'basemap'))

  const fail = useCallback(
    (error: unknown) => {
      const u = toUserFacingError(error)
      toast({ title: u.reason, description: u.action, tone: 'danger' })
    },
    [toast],
  )

  // 带 project 进来（分享链接、或者刚建好）：把会话切到这个项目，外壳与查询都对齐
  useEffect(() => {
    if (!projectId || entered.current === projectId) return
    if (session.access?.activeProjectId === projectId) {
      entered.current = projectId
      return
    }
    entered.current = projectId
    void enterProjectFlow(projectId, {
      enterProject: (id) => authApi.enterProject({ projectId: id }),
      apply: async (next) => {
        await applySession(client, next)
        pushRecent(scope, projectId)
      },
      refresh: () => client.invalidateQueries({ queryKey: sessionKey }),
      notify: ({ title, description }) => toast({ title, description, tone: 'danger' }),
      go: () => {},
    })
  }, [projectId, session.access?.activeProjectId, client, scope, toast])

  const done: Record<WizardStepKey, boolean> = {
    name: Boolean(projectId),
    basemap: progress.data ? basemapDone(progress.data) : false,
    poi: progress.data ? firstPoiDone(progress.data) : false,
    slots: progress.data ? slotsDone(progress.data) : false,
    release: Boolean(progress.data?.lastReleaseAt),
  }

  const currentIndex = WIZARD_STEPS.findIndex((s) => s.key === current)
  const go = (key: WizardStepKey) => setStep(key)

  const nextKey = (): WizardStepKey => {
    const i = WIZARD_STEPS.findIndex((s) => s.key === current)
    return WIZARD_STEPS[Math.min(i + 1, WIZARD_STEPS.length - 1)]?.key ?? 'release'
  }

  const finishStep = () => {
    if (current === 'release') {
      if (projectId) switchProject(projectId)
      return
    }
    setStep(nextKey())
  }

  const createProject = async () => {
    const trimmed = name.trim()
    if (!trimmed || creating) return
    setCreating(true)
    try {
      const created = await api.project.create(
        { name: trimmed },
        { context: { idempotencyKey: crypto.randomUUID() } },
      )
      clearDraft(scope)
      await client.invalidateQueries({ queryKey: ['project'] })
      await client.invalidateQueries({ queryKey: ['project-summaries'] })
      setStep(null)
      entered.current = created.id
      await enterProjectFlow(created.id, {
        enterProject: (id) => authApi.enterProject({ projectId: id }),
        apply: async (next) => {
          await applySession(client, next)
          pushRecent(scope, created.id)
        },
        refresh: () => client.invalidateQueries({ queryKey: sessionKey }),
        notify: ({ title, description }) => toast({ title, description, tone: 'danger' }),
        go: () => {},
      })
      void navigate({
        to: '/projects/new',
        search: { project: created.id, p: created.id },
        replace: true,
      } as never)
    } catch (error) {
      fail(error)
    } finally {
      setCreating(false)
    }
  }

  const pickFile = (picked: File | null) => {
    if (!picked) return
    setFile(picked)
    setSpaceName(spaceNameFromFile(picked.name))
    setUpload(null)
  }

  const useBasemap = async () => {
    if (!projectId || busy) return
    if (basemap) return finishStep()
    if (!file) return
    setBusy(true)
    try {
      let target: Space | undefined = space
      if (!target) {
        target = await api.space.create({
          projectId,
          parentId: null,
          kind: 'area',
          name: { zh: spaceName.trim() || '一层' },
        })
        await client.invalidateQueries({ queryKey: ['space'] })
      }
      setUpload({ progress: 0, label: '正在上传', failed: false })
      const version = await api.basemap.upload({ spaceId: target.id, file, activate: true })
      setUpload({ progress: 0, label: '排队中', failed: false })
      for await (const p of await api.basemap.progress({ id: version.id })) {
        setUpload({
          progress: p.progress,
          label: STAGE_LABEL[p.stage ?? ''] ?? '处理中',
          failed: p.status === 'failed',
        })
        if (p.status === 'ready' || p.status === 'failed') break
      }
      await client.invalidateQueries({ queryKey: ['space'] })
      await client.invalidateQueries({ queryKey: ['project'] })
      const result = await api.basemap.get({ id: version.id })
      if (result.status !== 'ready') throw new Error('底图没有处理成功')
      finishStep()
    } catch (error) {
      setUpload((u) => (u ? { ...u, failed: true } : u))
      fail(error)
    } finally {
      setBusy(false)
    }
  }

  const placePoi = async () => {
    if (!projectId || !space || !basemap || busy) return
    // 已经有点位：这一步不用再放，直接往下
    if ((pois.data?.length ?? 0) > 0 || !pin) return finishStep()
    const trimmed = poiName.trim()
    if (!trimmed) return
    setBusy(true)
    try {
      await api.poi.create({
        spaceId: space.id,
        name: { zh: trimmed },
        pixel: {
          x: Math.min(basemap.width, Math.max(0, Math.round(pin.x * basemap.width))),
          y: Math.min(basemap.height, Math.max(0, Math.round(pin.y * basemap.height))),
        },
      })
      await client.invalidateQueries({ queryKey: ['poi'] })
      await client.invalidateQueries({ queryKey: ['project'] })
      await client.invalidateQueries({ queryKey: ['project-summaries'] })
      finishStep()
    } catch (error) {
      fail(error)
    } finally {
      setBusy(false)
    }
  }

  const createSlot = async () => {
    if (!projectId || busy) return
    if ((slots.data?.length ?? 0) > 0) return finishStep()
    const trimmed = slotName.trim()
    if (!trimmed) return
    setBusy(true)
    try {
      await api.deviceSlot.create({ projectId, name: trimmed })
      await client.invalidateQueries({ queryKey: ['deviceSlot'] })
      await client.invalidateQueries({ queryKey: ['project'] })
      await client.invalidateQueries({ queryKey: ['project-summaries'] })
      finishStep()
    } catch (error) {
      fail(error)
    } finally {
      setBusy(false)
    }
  }

  const publish = async () => {
    if (!projectId || publishing) return
    setPublishing(true)
    try {
      let release = await api.release.create({ projectId })
      // 生成版本在后台跑；有在役设备就顺势全量下发一次。
      // 一台设备都没有时下发接口会拒绝（ROLLOUT_NO_TARGETS），先只生成版本，
      // 屏激活后到发布页把这一版下发一次即可。
      for (let i = 0; i < 90 && release.status === 'building'; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000))
        release = await api.release.get({ id: release.id })
      }
      if (release.status !== 'ready') throw new Error('版本没有生成成功')
      if ((progressData?.devices ?? 0) > 0)
        await api.rollout.create({ releaseId: release.id, targetKind: 'all' })
      await client.invalidateQueries({ queryKey: ['release'] })
      await client.invalidateQueries({ queryKey: ['project'] })
      await client.invalidateQueries({ queryKey: ['project-summaries'] })
      switchProject(projectId)
    } catch (error) {
      fail(error)
    } finally {
      setPublishing(false)
    }
  }

  const onMapClick = (event: MouseEvent<HTMLElement>) => {
    if ((pois.data?.length ?? 0) > 0) return
    // 点在地名输入框里不算落点
    if ((event.target as HTMLElement).closest('input, .zj-wizard__pin-name')) return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
    const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))
    setPin({ x, y })
  }

  if (projectId && !progress.data && !progress.error) return <RowsSkeleton rows={4} />
  if (progress.error)
    return <LoadError error={progress.error} onRetry={() => void progress.refetch()} />

  const progressData: ProjectProgress | undefined = progress.data
  const devices = progressData?.devices ?? 0
  const firstRelease = !progressData?.lastReleaseAt

  return (
    <div className="zj-wizard">
      <ol className="zj-wizard__track" aria-label="建项目要做的五件事">
        {WIZARD_STEPS.map((s, index) => {
          const reachable = index <= currentIndex
          const status = wizardTrackStatus(s.key, current, done[s.key])
          const label = wizardTrackLabel(s.label, status, done[s.key])
          return (
            <li key={s.key}>
              {reachable && s.key !== 'name' ? (
                <button
                  type="button"
                  className="zj-wizard__step"
                  aria-label={label}
                  aria-current={s.key === current ? 'step' : undefined}
                  onClick={() => go(s.key)}
                >
                  <StepDot status={status} />
                </button>
              ) : (
                <span className="zj-wizard__step" data-flat>
                  <StepDot status={status} />
                  <span className="sr-only">{label}</span>
                </span>
              )}
            </li>
          )
        })}
      </ol>

      {current === 'name' && (
        <form
          className="zj-wizard__stage"
          onSubmit={(e) => {
            e.preventDefault()
            void createProject()
          }}
        >
          <h2 className="zj-wizard__title">给这个项目起个名字</h2>
          <Field
            label="项目名称"
            placeholder="项目名称"
            value={name}
            maxLength={100}
            autoFocus
            onChange={(e) => {
              setName(e.target.value)
              writeDraft(scope, e.target.value.trim())
            }}
          />
          <div className="zj-wizard__actions">
            <ObjButton
              variant="primary"
              disabled={!name.trim()}
              loading={creating}
              onPress={() => void createProject()}
            >
              建好这个项目
            </ObjButton>
          </div>
        </form>
      )}

      {current === 'basemap' && (
        <div className="zj-wizard__stage">
          <h2 className="zj-wizard__title">传一张平面图</h2>
          {basemap ? (
            <div className="zj-wizard__map zj-wizard__map--static">
              <img src={thumbUrl(basemap.assetId, 1600)} alt="平面图" draggable={false} />
            </div>
          ) : (
            <Slot id="wizard-basemap" filled={Boolean(file)}>
              <span className="zj-obj-slot__name">平面图</span>
              <label className="zj-wizard__drop">
                <span className="zj-wizard__file">
                  <ImagePlus {...glyph} aria-hidden />
                  <span className="zj-wizard__file-name">
                    {file ? file.name : '拖一张进来，或从电脑里选'}
                  </span>
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/tiff"
                  className="sr-only"
                  onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
                />
              </label>
              {file && (
                <Field
                  label="空间名称"
                  placeholder="空间名称"
                  value={spaceName}
                  maxLength={100}
                  onChange={(e) => setSpaceName(e.target.value)}
                />
              )}
              {upload && (
                <div className="zj-wizard__progress-text">
                  <span>{upload.label}</span>
                  <span className="font-mono tabular-nums">
                    {Math.round(upload.progress * 100)}%
                  </span>
                </div>
              )}
              {upload && (
                <div
                  className="zj-wizard__bar"
                  style={{ '--zj-wizard-progress': upload.progress } as CSSProperties}
                  role="progressbar"
                  aria-valuenow={Math.round(upload.progress * 100)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="底图上传与切图进度"
                >
                  <span />
                </div>
              )}
            </Slot>
          )}
          <StepActions
            primary="用这张平面图"
            disabled={!basemap && !file}
            busy={busy}
            onPrimary={() => void useBasemap()}
            onSkip={() => go('poi')}
          />
        </div>
      )}

      {current === 'poi' && (
        <div className="zj-wizard__stage">
          <h2 className="zj-wizard__title">在平面图上点一下，放第一个点位</h2>
          {!space || !basemap ? (
            <EmptySlot title="平面图">
              <ObjButton variant="secondary" size="sm" onPress={() => go('basemap')}>
                去传平面图
              </ObjButton>
            </EmptySlot>
          ) : (
            <div className="zj-wizard__map-wrap">
              <button
                type="button"
                className="zj-wizard__map"
                aria-label="在平面图上点一下，放第一个点位"
                onClick={onMapClick}
              >
                <img src={thumbUrl(basemap.assetId, 1600)} alt="平面图" draggable={false} />
                {(pois.data ?? []).map((poi) => (
                  <span
                    key={poi.id}
                    className="zj-wizard__existing"
                    style={{
                      left: `${Math.min(100, Math.max(0, (poi.pixel.x / basemap.width) * 100))}%`,
                      top: `${Math.min(100, Math.max(0, (poi.pixel.y / basemap.height) * 100))}%`,
                    }}
                  />
                ))}
                {pin && (
                  <span
                    className="zj-wizard__pin"
                    style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}
                  >
                    <MapPin {...glyph} aria-hidden />
                  </span>
                )}
              </button>
              {pin && (
                <div
                  className="zj-wizard__pin-name"
                  style={{
                    left: `${Math.min(88, Math.max(12, pin.x * 100))}%`,
                    top: `${pin.y * 100}%`,
                  }}
                >
                  <Field
                    label="点位名称"
                    placeholder="点位名称"
                    value={poiName}
                    maxLength={100}
                    autoFocus
                    onChange={(e) => setPoiName(e.target.value)}
                  />
                </div>
              )}
            </div>
          )}
          <StepActions
            primary="放好这个点位"
            disabled={
              !space || !basemap || ((pois.data?.length ?? 0) === 0 && (!pin || !poiName.trim()))
            }
            busy={busy}
            onPrimary={() => void placePoi()}
            onBack={() => go('basemap')}
            onSkip={() => go('slots')}
          />
        </div>
      )}

      {current === 'slots' && (
        <div className="zj-wizard__stage">
          <h2 className="zj-wizard__title">给第一块屏留个位置</h2>
          {(slots.data?.length ?? 0) > 0 ? (
            <p className="zj-wizard__note">{slots.data?.[0]?.name} 已经建好</p>
          ) : (
            <Field
              label="设备位名称"
              placeholder="如 1 号屏"
              value={slotName}
              maxLength={100}
              autoFocus
              onChange={(e) => setSlotName(e.target.value)}
            />
          )}
          <StepActions
            primary="建好这个设备位"
            disabled={(slots.data?.length ?? 0) === 0 && !slotName.trim()}
            busy={busy}
            onPrimary={() => void createSlot()}
            onBack={() => go('poi')}
            onSkip={() => go('release')}
          />
        </div>
      )}

      {current === 'release' && (
        <div className="zj-wizard__stage">
          <h2 className="zj-wizard__title">
            {firstRelease ? '把这一版发到屏上' : '再发一版，屏上就是最新内容'}
          </h2>
          {devices === 0 && <p className="zj-wizard__note">屏激活后回发布页把这一版下发一次</p>}
          <StepActions
            primary={firstRelease ? '发布第一版' : '再发一版'}
            busy={publishing}
            onPrimary={() => void publish()}
            onBack={() => go('slots')}
            onSkip={() => projectId && switchProject(projectId)}
            skipLabel="以后再说"
            extra={
              devices === 0 && projectId ? (
                <ObjButton
                  variant="secondary"
                  onPress={() =>
                    void navigate({
                      to: '/devices',
                      search: { p: projectId, create: '1' },
                    } as never)
                  }
                >
                  去激活屏
                </ObjButton>
              ) : undefined
            }
          />
        </div>
      )}
    </div>
  )
}

function StepActions({
  primary,
  disabled,
  busy,
  onPrimary,
  onBack,
  onSkip,
  skipLabel = '以后再说',
  extra,
}: {
  primary: string
  disabled?: boolean
  busy?: boolean
  onPrimary: () => void
  onBack?: (() => void) | undefined
  onSkip?: (() => void) | undefined
  skipLabel?: string
  extra?: ReactNode
}) {
  return (
    <div className="zj-wizard__actions">
      <ObjButton variant="primary" disabled={disabled || busy} loading={busy} onPress={onPrimary}>
        {primary}
      </ObjButton>
      {extra}
      {onSkip && (
        <ObjButton variant="secondary" disabled={busy} onPress={onSkip}>
          {skipLabel}
        </ObjButton>
      )}
      {onBack && (
        <ObjButton variant="secondary" ariaLabel="上一步" disabled={busy} onPress={onBack}>
          <ArrowLeft {...glyph} aria-hidden />
          上一步
        </ObjButton>
      )}
    </div>
  )
}
