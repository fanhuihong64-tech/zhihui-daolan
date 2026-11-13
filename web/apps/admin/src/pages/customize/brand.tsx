import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BRAND_LOGO_VARIANTS, type BrandLogoVariant, type ProjectBrand } from '@zhijing/contract'
import { Button, ColorPicker, cx, Input, icon, useToast, WHITE } from '@zhijing/ui'
import { ImagePlus, Save, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, assetUrl } from '../../api/client.ts'
import { MediaThumb } from '../../media/media-thumb.tsx'
import { MediaViewer, type ViewerItem } from '../../media/media-viewer.tsx'
import { LoadError, RowsSkeleton, toUserMessage } from '../states.tsx'
import { MediaPicker } from './media-picker.tsx'
import { LANG_LABELS } from './model.ts'

export const brandKey = (projectId: string) => ['brand', projectId] as const

export function useBrand(projectId: string | undefined) {
  return useQuery({
    queryKey: brandKey(projectId ?? ''),
    enabled: !!projectId,
    queryFn: () => api.brand.get({ projectId: projectId as string }),
  })
}

const VARIANTS: Record<BrandLogoVariant, { title: string; hint: string; dark: boolean }> = {
  horizontalLight: { title: '横版 · 浅底', hint: '浅色主题的顶栏', dark: false },
  horizontalDark: { title: '横版 · 深底', hint: '深色主题的顶栏', dark: true },
  squareLight: { title: '方版 · 浅底', hint: '浅色时的屏保与待机角标', dark: false },
  squareDark: { title: '方版 · 深底', hint: '深色时的屏保与待机角标', dark: true },
}

/** 挑终端此刻要用的 Logo：按主题挑深 / 浅底版，缺了退到另一种 */
export function pickLogo(
  brand: ProjectBrand | undefined,
  shape: 'horizontal' | 'square',
  theme: 'dark' | 'light',
) {
  if (!brand) return null
  const order: BrandLogoVariant[] =
    shape === 'horizontal'
      ? theme === 'dark'
        ? ['horizontalDark', 'horizontalLight', 'squareDark', 'squareLight']
        : ['horizontalLight', 'horizontalDark', 'squareLight', 'squareDark']
      : theme === 'dark'
        ? ['squareDark', 'squareLight', 'horizontalDark', 'horizontalLight']
        : ['squareLight', 'squareDark', 'horizontalLight', 'horizontalDark']
  for (const v of order) {
    const l = brand.logos[v]
    if (l) return { topbar: assetUrl(l.topbar.assetId), saver: assetUrl(l.screensaver.assetId) }
  }
  return null
}

function LogoSlot({
  variant,
  brand,
  canEdit,
  busy,
  onPick,
  onView,
  onClear,
}: {
  variant: BrandLogoVariant
  brand: ProjectBrand
  canEdit: boolean
  busy: boolean
  onPick: () => void
  onView?: () => void
  onClear: () => void
}) {
  const meta = VARIANTS[variant]
  const logo = brand.logos[variant]
  return (
    <div
      className="flex flex-col gap-2 rounded-card border border-line-hairline p-3"
      data-testid={`logo-${variant}`}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-body text-text-primary">{meta.title}</span>
        <span className="text-small text-text-muted">{meta.hint}</span>
      </div>
      <div
        className={cx(
          'flex aspect-video items-center justify-center overflow-hidden rounded-control p-4',
          meta.dark ? 'bg-surface-inverse' : 'bg-surface-page',
        )}
      >
        {logo ? (
          <MediaThumb
            src={assetUrl(logo.screensaver.assetId)}
            ratio="16/9"
            alt={`${meta.title} Logo`}
            label="Logo"
            surface="none"
            transparent={false}
            className="size-full rounded-none border-0"
            imgClassName="p-1"
            onClick={onView}
          />
        ) : (
          <span className={cx('text-small', meta.dark ? 'text-text-inverse' : 'text-text-muted')}>
            还没有上传
          </span>
        )}
      </div>
      {logo && (
        <p className="text-caption text-text-muted">
          原图{' '}
          <span className="font-mono tabular-nums">
            {logo.width}×{logo.height}
          </span>{' '}
          · 已生成顶栏{' '}
          <span className="font-mono tabular-nums">
            {logo.topbar.width}×{logo.topbar.height}
          </span>{' '}
          与屏保{' '}
          <span className="font-mono tabular-nums">
            {logo.screensaver.width}×{logo.screensaver.height}
          </span>
        </p>
      )}
      {canEdit && (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="secondary"
            loading={busy}
            leading={<ImagePlus {...icon} aria-hidden />}
            onClick={onPick}
          >
            {logo ? '换一张' : '上传或选图'}
          </Button>
          {logo && (
            <Button
              size="sm"
              variant="ghost"
              leading={<X {...icon} aria-hidden />}
              onClick={onClear}
            >
              去掉
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * 项目品牌：四种 Logo（自动生成终端顶栏与屏保尺寸）、品牌色（无极取色，推荐色取自 Logo）、欢迎语（按项目语种）。
 * 随下次发布的内容包下发。Logo 与待机播放的图片视频都在项目素材库里。
 */
export function BrandPanel({
  projectId,
  languages,
  canEdit,
}: {
  projectId: string
  languages: readonly string[]
  canEdit: boolean
}) {
  const brand = useBrand(projectId)
  const qc = useQueryClient()
  const { toast } = useToast()
  const [picking, setPicking] = useState<BrandLogoVariant | null>(null)
  const [busy, setBusy] = useState<BrandLogoVariant | 'save' | null>(null)
  const [viewIdx, setViewIdx] = useState<number | null>(null)
  const [color, setColor] = useState<string | null>(null)
  const [welcome, setWelcome] = useState<Record<string, string>>({})
  const b = brand.data
  useEffect(() => {
    if (!b) return
    setColor(b.brandColor)
    setWelcome(Object.fromEntries(b.welcome.map((w) => [w.lang, w.text])))
  }, [b])
  if (brand.error) return <LoadError error={brand.error} onRetry={() => void brand.refetch()} />
  if (!b) return <RowsSkeleton rows={4} />
  const viewerItems: ViewerItem[] = BRAND_LOGO_VARIANTS.flatMap((v) => {
    const l = b.logos[v]
    if (!l) return []
    return [
      {
        id: v,
        title: `${VARIANTS[v].title} Logo`,
        kind: 'image' as const,
        src: assetUrl(l.screensaver.assetId),
        thumb: assetUrl(l.screensaver.assetId),
        width: l.width,
        height: l.height,
        note: VARIANTS[v].hint,
      },
    ]
  })
  const welcomeList = languages
    .map((lang) => ({ lang, text: (welcome[lang] ?? '').trim() }))
    .filter((w) => w.text)
  const dirty =
    color !== b.brandColor ||
    JSON.stringify(welcomeList) !==
      JSON.stringify(b.welcome.filter((w) => languages.includes(w.lang)))

  const setLogo = async (variant: BrandLogoVariant, mediaId: string | null) => {
    setBusy(variant)
    try {
      const next = await api.brand.setLogo({ projectId, variant, mediaId })
      qc.setQueryData(brandKey(projectId), next)
      toast({
        tone: 'success',
        title: mediaId ? 'Logo 已更新，终端尺寸已自动生成' : 'Logo 已去掉',
        description: '下次发布内容时随内容包下发',
      })
    } catch (error) {
      toast({ tone: 'danger', title: toUserMessage(error) })
    } finally {
      setBusy(null)
    }
  }
  const save = async () => {
    setBusy('save')
    try {
      const next = await api.brand.save({
        projectId,
        brandColor: color,
        welcome: welcomeList,
        expectedVersion: b.version,
      })
      qc.setQueryData(brandKey(projectId), next)
      toast({ tone: 'success', title: '品牌已保存', description: '下次发布内容时随内容包下发' })
    } catch (error) {
      toast({ tone: 'danger', title: toUserMessage(error) })
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="flex flex-col gap-6" data-testid="brand-panel">
      <section aria-label="Logo" className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-body-large font-medium text-text-primary">Logo</h2>
          <p className="text-small text-text-muted">
            传透明底 PNG
            最好。终端顶栏用横版，屏保与待机角标用方版；深色主题自动换深底版，缺哪种就用另一种顶上。
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 tablet:grid-cols-2">
          {BRAND_LOGO_VARIANTS.map((v) => (
            <LogoSlot
              key={v}
              variant={v}
              brand={b}
              canEdit={canEdit}
              busy={busy === v}
              onPick={() => setPicking(v)}
              onView={
                b.logos[v] ? () => setViewIdx(viewerItems.findIndex((x) => x.id === v)) : undefined
              }
              onClear={() => void setLogo(v, null)}
            />
          ))}
        </div>
        <MediaViewer
          open={viewIdx !== null}
          items={viewerItems}
          index={viewIdx ?? 0}
          onIndexChange={setViewIdx}
          onClose={() => setViewIdx(null)}
          label="Logo"
        />
      </section>
      <section aria-label="品牌色与欢迎语" className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-body-large font-medium text-text-primary">品牌色与欢迎语</h2>
          <p className="text-small text-text-muted">
            品牌色用在终端主按钮与品牌位，「您在这里」始终是朱砂。某台或某类设备在「终端外观」里另设了品牌色时，以那里为准。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-body text-text-primary">品牌色</span>
          <ColorPicker
            label="项目品牌色"
            value={color}
            disabled={!canEdit}
            onChange={setColor}
            allowNone={{ label: '朱砂（默认）', swatchClassName: 'bg-accent-fill' }}
            suggestions={b.logoColors.map((c) => ({ value: c, name: '取自 Logo' }))}
            contrast={{ against: WHITE, min: 4.5, label: '白字' }}
            enforceContrast
            recentKey="zj.colors.brand"
          />
        </div>
        <div className="flex flex-col gap-2">
          {languages.map((lang) => (
            <div key={lang} className="flex items-center gap-3">
              <span className="w-24 shrink-0 text-small text-text-secondary">
                欢迎语 · {LANG_LABELS[lang]?.name ?? lang}
              </span>
              <span className="min-w-0 flex-1">
                <Input
                  aria-label={`欢迎语（${LANG_LABELS[lang]?.name ?? lang}）`}
                  maxLength={60}
                  disabled={!canEdit}
                  placeholder="不写就不显示"
                  value={welcome[lang] ?? ''}
                  onChange={(e) => setWelcome((w) => ({ ...w, [lang]: e.target.value }))}
                />
              </span>
            </div>
          ))}
        </div>
        {canEdit && (
          <div>
            <Button
              variant="secondary"
              disabled={!dirty}
              loading={busy === 'save'}
              leading={<Save {...icon} aria-hidden />}
              onClick={() => void save()}
            >
              保存品牌色与欢迎语
            </Button>
          </div>
        )}
      </section>
      <MediaPicker
        projectId={projectId}
        open={picking !== null}
        onOpenChange={(o) => !o && setPicking(null)}
        kinds={['image']}
        title={picking ? `选 ${VARIANTS[picking].title} Logo` : '选 Logo'}
        onPick={(items) => {
          const v = picking
          const m = items[0]
          if (v && m) void setLogo(v, m.id)
        }}
      />
    </div>
  )
}
