import type { APIRequestContext } from '@playwright/test'
import type { DeviceSlot } from '@zhijing/contract'
import { ensurePickerFixture } from './picker-fixture.ts'

/**
 * 设备位拖动与批量移动（B3-2）的测试数据。
 *
 * 复用 picker-fixture 的 PICKER-TEST 项目、24000×13500 底图、3×3 路网；
 * 这里在 y=6750 那条主路上摆 5 台设备位（横向等距，方便左对齐/等距/旋转断言），
 * 另加 1 台「未标位置」和 1 个与 A 完全重合的点位（验证叠放时按下先拿设备位）。
 */

export interface MoveFixture {
  projectId: string
  spaceId: string
  /** 5 台已标位置的设备位，按 x 升序 */
  slots: { id: string; name: string; x: number; y: number }[]
  /** 未标位置的设备位（用来验证「放到地图中心」） */
  unplacedId: string
  unplacedName: string
  /** 与第一台设备位同坐标的点位名 */
  overlapPoi: string
}

const Y = 6750
const XS = [11_200, 11_600, 12_000, 12_400, 12_800]
const NAME_PREFIX = '移动测试屏'
const UNPLACED = '移动测试屏 未标位置'
export const OVERLAP_POI = '重叠测试点'

async function json<T>(
  res: { ok(): boolean; status(): number; json(): Promise<unknown> },
  what: string,
): Promise<T> {
  if (!res.ok()) throw new Error(`${what} 失败：HTTP ${res.status()}`)
  return (await res.json()) as T
}

type SlotRow = Pick<DeviceSlot, 'id' | 'name' | 'position' | 'version'>

/** 设备位列表是游标分页：200 台压力屏必须翻完页才看得全 */
async function allSlots(request: APIRequestContext, projectId: string): Promise<SlotRow[]> {
  const out: SlotRow[] = []
  let cursor: string | null = null
  for (;;) {
    const query: string = `projectId=${projectId}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
    const page: { items: SlotRow[]; nextCursor: string | null } = await json<{
      items: SlotRow[]
      nextCursor: string | null
    }>(await request.get(`/v1/device-slots?${query}`), '读设备位')
    out.push(...page.items)
    if (!page.nextCursor) return out
    cursor = page.nextCursor
  }
}

export async function ensureMoveFixture(request: APIRequestContext): Promise<MoveFixture | null> {
  const base = await ensurePickerFixture(request)
  if (!base) return null

  const list = await allSlots(request, base.projectId)
  const byName = new Map(list.map((s) => [s.name, s]))

  const slots: MoveFixture['slots'] = []
  for (const [i, x] of XS.entries()) {
    const name = `${NAME_PREFIX} ${'ABCDE'[i]}`
    let row = byName.get(name)
    if (!row) {
      const created = await json<{ slot: SlotRow }>(
        await request.post('/v1/device-slots', {
          headers: { 'idempotency-key': `move-slot-${base.spaceId}-${i}` },
          data: {
            projectId: base.projectId,
            name,
            spaceId: base.spaceId,
            position: { pixel: { x, y: Y }, floor: 0 },
            heading: 0,
          },
        }),
        '建设备位',
      )
      row = created.slot
    } else if (!row.position || row.position.pixel.x !== x || row.position.pixel.y !== Y) {
      const updated = await json<DeviceSlot>(
        await request.patch(`/v1/device-slots/${row.id}`, {
          headers: { 'idempotency-key': `move-slot-reset-${row.id}-${Date.now()}` },
          data: {
            expectedVersion: row.version,
            spaceId: base.spaceId,
            position: { pixel: { x, y: Y }, floor: 0 },
            heading: 0,
          },
        }),
        '重置设备位位置',
      )
      row = updated
    }
    slots.push({ id: row.id, name, x, y: Y })
  }

  let unplaced = byName.get(UNPLACED)
  if (!unplaced) {
    const created = await json<{ slot: SlotRow }>(
      await request.post('/v1/device-slots', {
        headers: { 'idempotency-key': `move-slot-unplaced-${base.spaceId}` },
        data: { projectId: base.projectId, name: UNPLACED, spaceId: base.spaceId },
      }),
      '建未标位置的设备位',
    )
    unplaced = created.slot
  } else if (unplaced.position) {
    await request.patch(`/v1/device-slots/${unplaced.id}`, {
      headers: { 'idempotency-key': `move-slot-unplace-${unplaced.id}-${Date.now()}` },
      data: { expectedVersion: unplaced.version, position: null },
    })
  }

  // 与 A 完全重合的点位：移动设备模式下按下必须拿到设备位
  const pois = await json<{ items: { name: { zh: string }; pixel: { x: number; y: number } }[] }>(
    await request.get(`/v1/pois?projectId=${base.projectId}&spaceId=${base.spaceId}&limit=100`),
    '读点位',
  )
  const overlap = pois.items.find((p) => p.name.zh === OVERLAP_POI)
  if (!overlap) {
    await request.post('/v1/pois', {
      headers: { 'idempotency-key': `move-poi-overlap-${base.spaceId}` },
      data: {
        spaceId: base.spaceId,
        name: { zh: OVERLAP_POI },
        pixel: { x: XS[0], y: Y },
      },
    })
  }

  return {
    projectId: base.projectId,
    spaceId: base.spaceId,
    slots,
    unplacedId: unplaced.id,
    unplacedName: UNPLACED,
    overlapPoi: OVERLAP_POI,
  }
}

/** 压力用例：批量建 200 台设备位并摆成 20×10 的网格（一次 place 提交） */
export async function ensureStressSlots(
  request: APIRequestContext,
  fx: MoveFixture,
): Promise<{ id: string; x: number; y: number }[]> {
  const list = await allSlots(request, fx.projectId)
  const done = list.filter((s) => s.name.startsWith('压力屏'))
  if (done.length >= 200 && done.every((s) => s.position)) {
    // 上一次基准可能把它们拖到别处：按名称序号摆回 20×10 的固定网格，数字才可比
    const grid = (name: string) => {
      const n = Number(name.replace(/\D/g, '')) - 1
      return { x: 15_000 + (n % 20) * 60, y: 3000 + Math.floor(n / 20) * 60 }
    }
    const off = done.filter((s) => {
      const g = grid(s.name)
      return s.position?.pixel.x !== g.x || s.position?.pixel.y !== g.y
    })
    if (off.length) {
      await request.post('/v1/device-slots/place', {
        headers: { 'idempotency-key': `move-stress-reset-${Date.now()}` },
        data: {
          items: off.map((s) => ({
            id: s.id,
            expectedVersion: s.version,
            spaceId: fx.spaceId,
            pixel: grid(s.name),
            floor: 0,
          })),
        },
      })
    }
    return done.map((s) => ({ id: s.id, ...grid(s.name) }))
  }
  const created = await json<{ items: { slot: SlotRow }[] }>(
    await request.post('/v1/device-slots/batch', {
      headers: { 'idempotency-key': `move-stress-${fx.spaceId}-${Date.now()}` },
      data: {
        projectId: fx.projectId,
        spaceId: fx.spaceId,
        prefix: '压力屏',
        start: 1,
        count: 200,
      },
    }),
    '批量建设备位',
  )
  const placed = created.items.map((it, i) => ({
    id: it.slot.id,
    expectedVersion: it.slot.version,
    spaceId: fx.spaceId,
    pixel: { x: 15_000 + (i % 20) * 60, y: 3000 + Math.floor(i / 20) * 60 },
    floor: 0,
  }))
  await json(
    await request.post('/v1/device-slots/place', {
      headers: { 'idempotency-key': `move-stress-place-${Date.now()}` },
      data: { items: placed },
    }),
    '摆压力屏位置',
  )
  return placed.map((p) => ({ id: p.id, x: p.pixel.x, y: p.pixel.y }))
}
