/**
 * 起步区：底图有了、还没有点位时右栏只放这三块凹槽，从上到下就是顺序——
 * 拖入点位表（复用 t3i 的读表与落图，表里的分类自动建好）/ 拖入图标 / 在地图上点一下。
 * 做完的一块收成实心记号并显示数量。
 */
import { FileSpreadsheet, MapPin } from 'lucide-react'
import { useState } from 'react'
import { Slot, StepDot } from '../../objects/components.tsx'
import { IconDropSlot } from './icon-library.tsx'
import type { PoiSheetImportControl } from './import-panel.tsx'

export function StartZone({
  projectId,
  iconCount,
  poiCount,
  importControl,
  canEdit,
}: {
  projectId: string
  iconCount: number
  poiCount: number
  importControl: { current: PoiSheetImportControl | null }
  canEdit: boolean
}) {
  const [over, setOver] = useState(false)
  return (
    <ol className="zj-sp-start" data-testid="zj-start-zone" aria-label="开始放点位">
      <li>
        <Slot id="start-sheet" state={over ? 'over' : undefined} className="zj-sp-start__slot">
          <button
            type="button"
            className="zj-sp-slotbtn"
            disabled={!canEdit}
            data-testid="zj-start-sheet"
            onClick={() => importControl.current?.pick()}
            onDragOver={(e) => {
              if (![...e.dataTransfer.types].includes('Files')) return
              e.preventDefault()
              setOver(true)
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              const file = e.dataTransfer.files[0]
              setOver(false)
              if (!file) return
              e.preventDefault()
              e.stopPropagation()
              importControl.current?.open(file)
            }}
          >
            <span className="zj-sp-start__icon">
              <FileSpreadsheet aria-hidden />
            </span>
            <span className="zj-sp-start__text">
              拖入点位表
              <small>xlsx · csv</small>
            </span>
            <StepDot status="current" />
          </button>
        </Slot>
      </li>
      <li>
        <IconDropSlot
          projectId={projectId}
          id="start-icons"
          title="拖入图标"
          testId="zj-start-icons"
          meta={<small>{iconCount ? `已入库 ${iconCount}` : 'svg · png · jpg'}</small>}
        />
      </li>
      <li>
        <Slot id="start-tap" filled={poiCount > 0} className="zj-sp-start__slot">
          <span className="zj-sp-slotbtn" data-testid="zj-start-tap">
            <span className="zj-sp-start__icon">
              <MapPin aria-hidden />
            </span>
            <span className="zj-sp-start__text">在地图上点一下</span>
            <StepDot status={poiCount > 0 ? 'done' : 'todo'} />
          </span>
        </Slot>
      </li>
    </ol>
  )
}
