import { useQuery } from '@tanstack/react-query'
import { toUserFacingError } from '@zhijing/sdk'
import { Button, Dialog, icon } from '@zhijing/ui'
import { ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../api/client.ts'
import { MediaThumb } from '../../media/media-thumb.tsx'
import { MediaViewer, type ViewerItem } from '../../media/media-viewer.tsx'
import { formatBytes } from '../content/shared.tsx'

/**
 * 截屏原图：终端经签名地址上传的 JPEG。查看地址 10 分钟有效，所以每次打开都重新取，不缓存。
 * 没有原图（旧终端只回内联小图、上传失败）时说明原因，不显示空框。
 */
export function ScreenshotDialog({
  commandId,
  title,
  onClose,
}: {
  commandId: string | null
  title: string
  onClose: () => void
}) {
  const shot = useQuery({
    enabled: Boolean(commandId),
    queryKey: ['deviceCommand', 'screenshot', commandId],
    queryFn: () => api.deviceCommand.screenshot({ id: commandId as string }),
    staleTime: 0,
    gcTime: 0,
  })
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [viewing, setViewing] = useState(false)
  const data = shot.data
  return (
    <Dialog
      open={Boolean(commandId)}
      onOpenChange={(o) => {
        if (!o) {
          setSize(null)
          onClose()
        }
      }}
      width="wide"
      title={title}
      description={
        data?.url
          ? [
              size ? `${size.w} × ${size.h}` : null,
              data.bytes !== null ? formatBytes(data.bytes) : null,
              '链接 10 分钟内有效',
            ]
              .filter(Boolean)
              .join(' · ')
          : undefined
      }
      footer={
        data?.url ? (
          <a
            href={data.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 text-small text-text-secondary hover:text-text-primary"
          >
            <ExternalLink {...icon} aria-hidden />
            新窗口打开原图
          </a>
        ) : (
          <Button variant="ghost" onClick={onClose}>
            关闭
          </Button>
        )
      }
    >
      {shot.isPending ? (
        <div className="aspect-video w-full rounded-control bg-surface-hover" />
      ) : shot.error ? (
        <p className="text-small text-status-danger">{toUserFacingError(shot.error).reason}</p>
      ) : data?.url ? (
        // 原图大、走签名地址：统一的加载中 / 加载慢 / 失败重试（重试重新取一次签名地址）
        <MediaThumb
          src={data.url}
          ratio="auto"
          alt={title}
          label="截屏原图"
          testId="screenshot-original"
          surface="none"
          transparent={false}
          className="w-full rounded-control bg-surface-page"
          style={{ maxHeight: 'min(60vh, 520px)' }}
          onClick={() => setViewing(true)}
          onLoaded={(img) => setSize({ w: img.naturalWidth, h: img.naturalHeight })}
        />
      ) : (
        <p className="text-small text-text-muted">
          这条截屏没有原图：终端版本较旧只回了小图，或上传没成功。可以重新截一次
        </p>
      )}
      <MediaViewer
        open={viewing}
        items={
          data?.url
            ? [
                {
                  id: commandId ?? 'shot',
                  title,
                  kind: 'image',
                  src: data.url,
                  thumb: data.url,
                  width: size?.w ?? null,
                  height: size?.h ?? null,
                  byteSize: data.bytes,
                  note: '链接 10 分钟内有效',
                } satisfies ViewerItem,
              ]
            : []
        }
        index={0}
        onIndexChange={() => undefined}
        onClose={() => setViewing(false)}
        label="截屏"
      />
    </Dialog>
  )
}
