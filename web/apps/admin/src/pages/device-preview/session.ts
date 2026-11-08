/**
 * 一次游客会话（照抄安卓 guide/GuideState.kt 的 GuideSession）：模式、语言、大字、分类、选中、搜索词、导航、顺路游。
 * 回首页（闲置或点项目名）清空；换内容（草稿刷新）时保留会话，只去掉已不存在的点位。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { GuideModel, RouteChoice } from './model.ts'

export type GuideMode = 'home' | 'search' | 'detail' | 'nav' | 'attract'

export interface GuideSession {
  mode: GuideMode
  lang: string
  largeText: boolean
  category: string | null
  selectedId: string | null
  query: string
  navStops: string[]
  navTour: boolean
  routeChoice: RouteChoice
  stepFree: boolean
  trip: string[]
  homeRevision: number
  navRevision: number
  lastTouch: number
}

export const TRIP_MAX = 8

export function initialSession(model: GuideModel, now = Date.now()): GuideSession {
  return {
    mode: 'home',
    lang: model.uiDefaultLanguage,
    largeText: model.runtime.accessibility.largeText,
    category: null,
    selectedId: null,
    query: '',
    navStops: [],
    navTour: false,
    routeChoice: 'recommended',
    stepFree: false,
    trip: [],
    homeRevision: 0,
    navRevision: 0,
    lastTouch: now,
  }
}

export function isClean(s: GuideSession, model: GuideModel): boolean {
  return (
    s.mode === 'home' &&
    s.selectedId === null &&
    s.query === '' &&
    s.category === null &&
    s.lang === model.uiDefaultLanguage &&
    s.trip.length === 0 &&
    !s.stepFree &&
    s.navStops.length === 0 &&
    s.largeText === model.runtime.accessibility.largeText
  )
}

/** 换内容：保留会话与相机，去掉已不存在的点位；不可选的语言回默认 */
export function replaceContent(s: GuideSession, prev: GuideModel, next: GuideModel): GuideSession {
  const wasClean = isClean(s, prev)
  const ids = new Set(next.pois.map((p) => p.id))
  const out = { ...s }
  if (!next.languages.includes(out.lang)) out.lang = next.uiDefaultLanguage
  if (out.category && !next.categories.some((c) => c.key === out.category)) out.category = null
  out.trip = out.trip.filter((id) => ids.has(id))
  if (out.navStops.some((id) => !ids.has(id))) {
    out.navStops = out.navStops.filter((id) => ids.has(id))
    if (!out.navStops.length) {
      out.navTour = false
      if (out.mode === 'nav') out.mode = 'home'
    }
  }
  if (out.selectedId && !ids.has(out.selectedId)) {
    out.selectedId = null
    if (out.mode === 'detail') out.mode = 'home'
  }
  if (wasClean) {
    out.lang = next.uiDefaultLanguage
    out.largeText = next.runtime.accessibility.largeText
  }
  return out
}

export function resetToHome(s: GuideSession, model: GuideModel): GuideSession {
  return {
    ...initialSession(model, s.lastTouch),
    homeRevision: s.homeRevision + 1,
    navRevision: s.navRevision,
  }
}

export function useGuideSession(model: GuideModel) {
  const [s, set] = useState(() => initialSession(model))
  const prev = useRef(model)
  useEffect(() => {
    if (prev.current === model) return
    const old = prev.current
    prev.current = model
    set((cur) => replaceContent(cur, old, model))
  }, [model])

  const patch = useCallback(
    (p: Partial<GuideSession> | ((s: GuideSession) => Partial<GuideSession>)) => {
      set((cur) => ({ ...cur, ...(typeof p === 'function' ? p(cur) : p) }))
    },
    [],
  )

  const act = {
    /** 触摸：屏保中的第一下只唤醒（返回 true 表示被唤醒吃掉） */
    touch(): boolean {
      let woke = false
      set((cur) => {
        if (cur.mode === 'attract') {
          woke = true
          return { ...cur, mode: 'home', lastTouch: Date.now() }
        }
        return { ...cur, lastTouch: Date.now() }
      })
      return woke
    },
    select(id: string | null) {
      patch({ selectedId: id, mode: id ? 'detail' : 'home' })
    },
    toggleCategory(key: string) {
      patch((cur) => {
        const category = cur.category === key ? null : key
        const sel = cur.selectedId ? model.pois.find((p) => p.id === cur.selectedId) : null
        const keep = sel ? model.inCategory(sel, category) : true
        return { category, ...(keep ? {} : { selectedId: null, mode: 'home' as const }) }
      })
    },
    openSearch() {
      patch({ selectedId: null, mode: 'search' })
    },
    closeSearch() {
      patch({ query: '', mode: 'home' })
    },
    setQuery(q: string) {
      patch({ query: q.slice(0, 40) })
    },
    setLang(lang: string) {
      patch({ lang })
    },
    toggleLarge() {
      patch((cur) => ({ largeText: !cur.largeText }))
    },
    toggleStepFree() {
      patch((cur) => ({ stepFree: !cur.stepFree }))
    },
    toggleTrip(id: string) {
      patch((cur) =>
        cur.trip.includes(id)
          ? { trip: cur.trip.filter((x) => x !== id) }
          : cur.trip.length >= TRIP_MAX
            ? {}
            : { trip: [...cur.trip, id] },
      )
    },
    startNav(stops: string[], tour: boolean) {
      if (!stops.length) return
      patch((cur) => ({
        navStops: stops,
        navTour: tour && stops.length > 1,
        routeChoice: cur.stepFree ? 'step_free' : 'recommended',
        mode: 'nav',
        navRevision: cur.navRevision + 1,
      }))
    },
    setRouteChoice(routeChoice: RouteChoice) {
      patch({ routeChoice })
    },
    exitNav() {
      patch((cur) => {
        const back = !cur.navTour ? (cur.navStops[0] ?? null) : null
        return { navStops: [], navTour: false, selectedId: back, mode: back ? 'detail' : 'home' }
      })
    },
    resetToHome() {
      set((cur) => resetToHome(cur, model))
    },
    enterAttract() {
      set((cur) => ({ ...resetToHome(cur, model), mode: 'attract' }))
    },
  }
  return [s, act] as const
}

export type GuideActions = ReturnType<typeof useGuideSession>[1]
