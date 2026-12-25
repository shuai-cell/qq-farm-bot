export interface SolarEventLike {
  id: number | string
}

export interface SolarSeasonLike {
  id: number | string
  name?: string
  eventIds?: Array<number | string> | null
}

export type SolarTabKey = number | 'other'

export interface SolarTab<T, S> {
  key: SolarTabKey
  name: string
  events: T[]
  season: S | null
}

const idKey = (value: number | string) => String(value)

/** 服务端返回但未被任何季度 eventIds 收录的节令。 */
export function solarOrphanEvents<T extends SolarEventLike, S extends SolarSeasonLike>(
  events: readonly T[] | null | undefined,
  seasons: readonly S[] | null | undefined,
): T[] {
  const owned = new Set((seasons ?? []).flatMap(season => (season.eventIds ?? []).map(idKey)))
  return (events ?? []).filter(event => !owned.has(idKey(event.id)))
}

/**
 * 季度页签 + 仅在存在无归属节令时追加“其他节令”页签。
 * season 保留服务端对象（litCount / totalCount / rewards 原样使用）；其他节令没有季度对象，不显示集齐奖励。
 */
export function solarTabs<T extends SolarEventLike, S extends SolarSeasonLike>(
  events: readonly T[] | null | undefined,
  seasons: readonly S[] | null | undefined,
): SolarTab<T, S>[] {
  const list = events ?? []
  const tabs: SolarTab<T, S>[] = (seasons ?? []).map((season) => {
    const ids = new Set((season.eventIds ?? []).map(idKey))
    return {
      key: Number(season.id),
      name: season.name || `季度 ${season.id}`,
      events: list.filter(event => ids.has(idKey(event.id))),
      season,
    }
  })
  const orphans = solarOrphanEvents(list, seasons)
  if (orphans.length)
    tabs.push({ key: 'other', name: '其他节令', events: orphans, season: null })
  return tabs
}

/** 保留有效选择，首次优先显示服务端默认节令，再看下个可用节令。 */
export function resolveSolarTab(
  tabs: readonly SolarTab<SolarEventLike, SolarSeasonLike>[],
  current: SolarTabKey,
  defaultEventId?: number | string,
  preferredEventId?: number | string,
): SolarTabKey {
  if (tabs.some(tab => tab.key === current))
    return current
  for (const id of [defaultEventId, preferredEventId]) {
    if (id == null)
      continue
    const target = tabs.find(tab => tab.events.some(event => idKey(event.id) === idKey(id)))
    if (target)
      return target.key
  }
  const quarters = tabs.filter(tab => tab.season)
  return quarters[quarters.length - 1]?.key ?? tabs[0]?.key ?? 0
}
