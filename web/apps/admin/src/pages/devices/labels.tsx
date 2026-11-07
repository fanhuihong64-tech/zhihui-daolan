import type { IssuedActivationCode } from '@zhijing/contract'
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { encode } from 'uqr'
import { formatCode } from './fleet.ts'
import './labels.css'

/** 一页 A4 放 8 枚（2 列 × 4 行），每枚约 95 × 69 mm，沿细线裁开 */
export const LABELS_PER_PAGE = 8

/** 二维码：内容就是激活码本身（扫码枪或终端摄像头读出即可输入），黑白、无边距，SVG 矢量打印不糊 */
export function QrCode({ value, label }: { value: string; label: string }) {
  const { path, size } = useMemo(() => {
    const qr = encode(value, { ecc: 'M', border: 0 })
    let d = ''
    qr.data.forEach((row, y) => {
      row.forEach((on, x) => {
        if (on) d += `M${x} ${y}h1v1h-1z`
      })
    })
    return { path: d, size: qr.size }
  }, [value])
  return (
    <svg
      className="zj-label-qr"
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
    >
      <path d={path} />
    </svg>
  )
}

export interface LabelSheetProps {
  codes: readonly IssuedActivationCode[]
  projectName: string
  /** 设备位所在空间（标签上帮安装工对位置） */
  spaceName: (slotId: string) => string | undefined
  formatDate: (iso: string) => string
}

function Label({
  code,
  projectName,
  space,
  expires,
}: {
  code: IssuedActivationCode
  projectName: string
  space: string | undefined
  expires: string
}) {
  const pretty = formatCode(code.code)
  return (
    <article className="zj-label">
      <header className="zj-label-head">
        <span>知径 · 设备激活码</span>
        <span className="zj-label-project">{projectName}</span>
      </header>
      <div className="zj-label-body">
        <div className="zj-label-main">
          <p className="zj-label-slot">{code.slotName}</p>
          {space && <p className="zj-label-space">{space}</p>}
          <p className="zj-label-code">{pretty}</p>
        </div>
        <QrCode value={pretty} label={`激活码 ${pretty} 的二维码`} />
      </div>
      <footer className="zj-label-foot">
        <p>终端开机后点「使用激活码」，输入上面 12 位码，不分大小写</p>
        <p>
          有效期至 <span className="zj-label-mono">{expires}</span> · 只能激活一台
        </p>
      </footer>
    </article>
  )
}

/** A4 标签页（打印与预览共用）。固定浅色主题：打印永远是白纸黑字 */
export function LabelSheet({ codes, projectName, spaceName, formatDate }: LabelSheetProps) {
  const pages: IssuedActivationCode[][] = []
  for (let i = 0; i < codes.length; i += LABELS_PER_PAGE)
    pages.push(codes.slice(i, i + LABELS_PER_PAGE))
  return (
    <div data-theme="light" className="zj-label-sheet">
      {pages.map((page, i) => (
        <section key={page[0]?.slotId ?? i} className="zj-label-page" aria-label={`第 ${i + 1} 页`}>
          {page.map((c) => (
            <Label
              key={c.slotId}
              code={c}
              projectName={projectName}
              space={spaceName(c.slotId)}
              expires={formatDate(c.expiresAt)}
            />
          ))}
        </section>
      ))}
    </div>
  )
}

/** 预览：把第一页 A4 按容器宽度等比缩小（不重排，所见即所印） */
export function LabelPreview(props: LabelSheetProps) {
  const box = useRef<HTMLElement>(null)
  const [scale, setScale] = useState(0.5)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const update = () => {
      // A4 宽 210mm = 793.7px（96dpi）
      setScale(el.clientWidth / 793.7)
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const first = props.codes.slice(0, LABELS_PER_PAGE)
  return (
    <figure ref={box} className="zj-label-preview" aria-label="标签打印预览（第 1 页）">
      <div className="zj-label-preview-inner" style={{ transform: `scale(${scale})` }}>
        <LabelSheet {...props} codes={first} />
      </div>
    </figure>
  )
}

/** 打印：把标签页挂到 body 下的打印根节点，调起系统打印；打印样式只显示这个节点 */
export function usePrintLabels(): { print: (sheet: ReactNode) => void; portal: ReactNode } {
  const [sheet, setSheet] = useState<ReactNode>(null)
  const pending = useRef(false)
  useLayoutEffect(() => {
    if (!sheet || !pending.current) return
    pending.current = false
    // 等二维码 SVG 排好版再打印
    const id = requestAnimationFrame(() => {
      window.print()
    })
    return () => cancelAnimationFrame(id)
  }, [sheet])
  return {
    print: (next) => {
      pending.current = true
      setSheet(next)
    },
    portal: sheet ? createPortal(<div id="zj-print-root">{sheet}</div>, document.body) : null,
  }
}
