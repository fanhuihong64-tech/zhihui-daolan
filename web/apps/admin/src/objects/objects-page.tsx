import { Eye, Send, Trash2 } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Card, Grip, ObjButton, type ObjectState, Slot, StepDot, Surface } from './components.tsx'
import { LogoMark } from './logo-mark.tsx'
import './objects-page.css'

/**
 * 物件样板页 /_objects（2A-1）：五物件各自的常态，加一个能真拖、真按住的组合场景。
 * 页面只用基件拼，外观数值全部在 objects/tokens.css；?notext=1 遮掉除物件名外的文字做无字测试。
 */

const NOTEXT = new URLSearchParams(window.location.search).get('notext') === '1'

const DEVICES = [
  { id: 'screen-01', name: '导览屏-01' },
  { id: 'screen-02', name: '导览屏-02' },
] as const

const DEVICE_NAME: ReadonlyMap<string, string> = new Map(
  DEVICES.map((device) => [device.id, device.name]),
)

const SLOTS = [
  { id: 'shaoshan', name: '韶山红色记忆城' },
  { id: 'blank', name: '空白项目' },
] as const

type Placement = Record<string, string | null>

const CARD_STATES: Array<[string, ObjectState | undefined]> = [
  ['常态', undefined],
  ['悬停', 'hover'],
  ['按下', 'active'],
  ['选中', 'selected'],
  ['禁用', 'disabled'],
]

const BUTTON_STATES: Array<[string, ObjectState | undefined]> = [
  ['常态', undefined],
  ['悬停', 'hover'],
  ['按下', 'active'],
  ['禁用', 'disabled'],
]

const GRIP_STATES: Array<[string, ObjectState | undefined]> = [
  ['常态', undefined],
  ['悬停', 'hover'],
  ['按住', 'active'],
  ['禁用', 'disabled'],
]

const SURFACE_STATES: Array<[string, ObjectState | undefined]> = [
  ['常态', undefined],
  ['悬停', 'hover'],
  ['按下', 'active'],
]

function Specimen({
  label,
  className,
  children,
}: {
  label: string
  className?: string
  children: ReactNode
}) {
  return (
    <figure className={className ? `obj-specimen ${className}` : 'obj-specimen'}>
      <div className="obj-specimen__stage">{children}</div>
      <figcaption className="obj-specimen__label">{label}</figcaption>
    </figure>
  )
}

function Block({ index, name, children }: { index: string; name: string; children: ReactNode }) {
  return (
    <section className="obj-block">
      <header className="obj-block__head">
        <span className="obj-block__index">{index}</span>
        <h2 className="obj-block__name">{name}</h2>
      </header>
      <div className="obj-block__row">{children}</div>
    </section>
  )
}

export function ObjectsPage() {
  const [placed, setPlaced] = useState<Placement>({ shaoshan: null, blank: null })
  const [published, setPublished] = useState(false)

  const put = (deviceId: string) => (slotId: string) =>
    setPlaced((prev) => (slotId in prev ? { ...prev, [slotId]: deviceId } : prev))

  const free = DEVICES.filter((device) => !Object.values(placed).includes(device.id))

  return (
    <div className={NOTEXT ? 'zj-objects zj-objects--notext' : 'zj-objects'}>
      <div className="obj-wrap">
        <header className="obj-head">
          <LogoMark className="obj-head__logo" />
        </header>

        <Block index="01" name="纸面">
          {SURFACE_STATES.map(([label, state]) => (
            <Specimen key={label} label={label}>
              <Surface state={state}>
                <span className="obj-surface__title">滴水洞</span>
                <span className="obj-surface__meta">距东门 2.4 公里</span>
              </Surface>
            </Specimen>
          ))}
        </Block>

        <Block index="02" name="卡片">
          {CARD_STATES.map(([label, state]) => (
            <Specimen key={label} label={label}>
              <Card state={state}>
                <span className="obj-card__title">毛泽东同志故居</span>
                <span className="obj-card__meta">3 个点位 · 版本 2026-11-12</span>
              </Card>
            </Specimen>
          ))}
        </Block>

        <Block index="03" name="按钮">
          <div className="obj-variants">
            <div className="obj-variant">
              <span className="obj-variant__name">主</span>
              <div className="obj-variant__row">
                {BUTTON_STATES.map(([label, state]) => (
                  <Specimen key={label} label={label}>
                    <ObjButton variant="primary" state={state}>
                      <Send size={16} strokeWidth={1.75} aria-hidden="true" />
                      发布
                    </ObjButton>
                  </Specimen>
                ))}
              </div>
            </div>

            <div className="obj-variant">
              <span className="obj-variant__name">次</span>
              <div className="obj-variant__row">
                {BUTTON_STATES.map(([label, state]) => (
                  <Specimen key={label} label={label}>
                    <ObjButton variant="secondary" state={state}>
                      <Eye size={16} strokeWidth={1.75} aria-hidden="true" />
                      预览
                    </ObjButton>
                  </Specimen>
                ))}
              </div>
            </div>

            <div className="obj-variant">
              <span className="obj-variant__name">危险</span>
              <div className="obj-variant__row">
                <Specimen label="常态">
                  <ObjButton variant="danger">
                    <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
                    移除
                  </ObjButton>
                </Specimen>
                <Specimen label="按住中" className="obj-specimen--hold">
                  <ObjButton variant="danger" state="active">
                    <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
                    移除
                  </ObjButton>
                </Specimen>
                <Specimen label="禁用">
                  <ObjButton variant="danger" disabled>
                    <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
                    移除
                  </ObjButton>
                </Specimen>
              </div>
            </div>
          </div>
        </Block>

        <Block index="04" name="抓手件">
          {GRIP_STATES.map(([label, state]) => (
            <Specimen key={label} label={label}>
              <Grip id={`grip-${label}`} state={state}>
                导览屏-03
              </Grip>
            </Specimen>
          ))}
        </Block>

        <Block index="05" name="凹槽">
          <Specimen label="常态">
            <Slot id="slot-normal">
              <span className="zj-obj-slot__name">空白项目</span>
            </Slot>
          </Specimen>
          <Specimen label="靠近">
            <Slot id="slot-over" state="over">
              <span className="zj-obj-slot__name">空白项目</span>
            </Slot>
          </Specimen>
          <Specimen label="已放入">
            <Slot id="slot-filled" filled>
              <span className="zj-obj-slot__name">空白项目</span>
              <Grip id="grip-filled" className="obj-slot__grip">
                导览屏-04
              </Grip>
            </Slot>
          </Specimen>
          <Specimen label="禁用">
            <Slot id="slot-disabled" disabled>
              <span className="zj-obj-slot__name">空白项目</span>
            </Slot>
          </Specimen>
        </Block>

        <section className="obj-scene">
          <div className="obj-scene__main">
            <div className="obj-dnd">
              <div className="obj-dnd__grips">
                {free.map((device) => (
                  <Grip key={device.id} id={device.id} onDrop={put(device.id)}>
                    {device.name}
                  </Grip>
                ))}
              </div>
              <div className="obj-dnd__slots">
                {SLOTS.map((slot) => (
                  <Slot key={slot.id} id={slot.id} filled={Boolean(placed[slot.id])}>
                    <span className="zj-obj-slot__name">{slot.name}</span>
                    {placed[slot.id] ? (
                      <Grip id={`placed-${slot.id}`} className="obj-slot__grip">
                        {DEVICE_NAME.get(placed[slot.id] ?? '')}
                      </Grip>
                    ) : null}
                  </Slot>
                ))}
              </div>
            </div>

            <div className="obj-flow">
              <div className="obj-flow__step">
                <StepDot status="done" />
                <span className="obj-flow__index">01</span>
                <span className="obj-flow__name">选择内容</span>
              </div>
              <span className="obj-flow__line" data-done="true" />
              <div className="obj-flow__step">
                <StepDot status="current" />
                <span className="obj-flow__index">02</span>
                <span className="obj-flow__name">校对</span>
              </div>
              <span className="obj-flow__line" />
              <div className="obj-flow__step">
                <StepDot status={published ? 'done' : 'todo'} />
                <span className="obj-flow__index">03</span>
                <span className="obj-flow__name">发布</span>
              </div>
            </div>

            <div className="obj-actions">
              <ObjButton variant="primary" onPress={() => setPublished(true)}>
                <Send size={16} strokeWidth={1.75} aria-hidden="true" />
                发布到 2 台屏
              </ObjButton>
              <ObjButton variant="secondary">
                <Eye size={16} strokeWidth={1.75} aria-hidden="true" />
                预览
              </ObjButton>
              <ObjButton
                variant="danger"
                onPress={() => setPlaced({ shaoshan: null, blank: null })}
              >
                <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
                移除
              </ObjButton>
            </div>
          </div>

          <div className="obj-scene__side">
            <aside className="obj-dark">
              <span className="obj-dark__line" aria-hidden="true" />
              <div className="obj-dark__numbers">
                <div>
                  <span className="obj-dark__value obj-dark__value--accent">2</span>
                  <span className="obj-dark__label">台待发布</span>
                </div>
                <div>
                  <span className="obj-dark__value">12</span>
                  <span className="obj-dark__label">在线屏</span>
                </div>
              </div>
            </aside>

            <Card>
              <span className="obj-card__title">韶山红色记忆城</span>
              <span className="obj-card__meta">12 台屏 · 版本 2026-11-12</span>
            </Card>

            <Card accent>
              <span className="obj-card__head">
                <span className="obj-card__title">待发布的语音导览</span>
                <span className="obj-tag">待发布</span>
              </span>
              <span className="obj-card__meta">3 条 · 校对完成</span>
            </Card>
          </div>
        </section>
      </div>
    </div>
  )
}
