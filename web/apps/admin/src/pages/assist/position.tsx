import type { AssistRequest } from '@zhijing/contract'
import { Button, cx } from '@zhijing/ui'
import { useState } from 'react'
import { assetUrl, thumbUrl } from '../../api/client.ts'
import { useSpaces } from '../../api/queries.ts'
import { MediaViewer } from '../../media/media-viewer.tsx'

/** 底图放大倍数：裁出设备附近一块，求助点居中 */
const ZOOM = 1.6

/**
 * 求助设备在底图上的位置：以设备位为中心裁一块底图，朱砂圆点标位置（紧急）。
 * 设备位没标位置、空间没底图时如实说明，不画假图。
 */
export function AssistPosition({
  request,
  className,
}: {
  request: Pick<AssistRequest, 'projectId' | 'spaceId' | 'spaceName' | 'position' | 'slotName'>
  className?: string
}) {
  const spaces = useSpaces(request.position ? request.projectId : undefined)
  const [viewing, setViewing] = useState(false)
  const space = spaces.data?.find((s) => s.id === request.spaceId)
  const basemap = space?.basemap
  const where = [request.spaceName, request.slotName].filter(Boolean).join(' · ')

  if (!request.position)
    return (
      <p className={cx('text-small text-text-muted', className)}>
        设备位还没在底图上标位置{where ? `（${where}）` : ''}
      </p>
    )
  if (!basemap)
    return (
      <p className={cx('text-small text-text-muted', className)}>
        {spaces.isPending ? '正在载入底图…' : `${where || '这个空间'}还没有底图`}
      </p>
    )
  const { x, y } = request.position.pixel
  return (
    <figure className={cx('flex flex-col gap-1', className)}>
      <div
        className="relative w-full overflow-hidden rounded-control border border-line-hairline bg-surface-page"
        style={{ aspectRatio: '5 / 2' }}
        role="img"
        aria-label={`求助设备在底图上的位置：${where}，底图坐标 ${Math.round(x)}, ${Math.round(y)}`}
      >
        <img
          src={assetUrl(basemap.assetId)}
          alt=""
          draggable={false}
          className="absolute top-1/2 left-1/2 max-w-none select-none"
          style={{
            width: `${ZOOM * 100}%`,
            transform: `translate(-${(x / basemap.width) * 100}%, -${(y / basemap.height) * 100}%)`,
          }}
        />
        <span className="absolute top-1/2 left-1/2 flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-round bg-accent-fill ring-2 ring-surface-card">
          <span className="size-2 rounded-round bg-surface-card" />
        </span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <figcaption className="min-w-0 truncate text-caption text-text-muted">{where}</figcaption>
        <Button size="sm" variant="ghost" onClick={() => setViewing(true)}>
          看全图
        </Button>
      </div>
      <MediaViewer
        open={viewing}
        items={[
          {
            id: basemap.assetId,
            title: `${space?.name.zh ?? '空间'} · 底图`,
            kind: 'image',
            src: assetUrl(basemap.assetId),
            thumb: thumbUrl(basemap.assetId, 960),
            width: basemap.width,
            height: basemap.height,
            note: where,
          },
        ]}
        index={0}
        onIndexChange={() => undefined}
        onClose={() => setViewing(false)}
        label="底图"
      />
    </figure>
  )
}
