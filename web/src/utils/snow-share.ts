import type { MallGoodsDto } from '@/stores/commerce'

// Mall 1065，见 snow-village-gift-2026-12-25-assets-manifest.json。
export const snowStart = Date.parse('2026-12-24T10:00:00+08:00')
export const snowEnd = Date.parse('2027-01-11T00:00:00+08:00')
export const snowPeriod = '2026-12-24 10:00:00 – 2027-01-10 23:59:59'
export const snowDefaults = { enabled: false, start: '09:00', end: '12:00', url: '' }
export type SnowSettings = typeof snowDefaults

export function snowActive(now: number) {
  return now >= snowStart && now < snowEnd
}

export function snowTime(now: number) {
  const iso = new Date(now + 8 * 3600000).toISOString()
  return { day: iso.slice(0, 10), time: iso.slice(11, 16) }
}

export function validWindow({ start, end }: SnowSettings) {
  const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/
  return time.test(start) && time.test(end) && start < end
}

// 只接受用户复制的 QQ 网页链接，不把登录握手或自定义协议当作卡片。
export function validCard(value: string) {
  if (!/^https:\/\//i.test(value) || /[\s\\]/.test(value))
    return false
  try {
    const url = new URL(value)
    return !url.username && !url.password && !url.port
      && /(?:^|\.)(?:qq\.com|url\.cn)$/.test(url.hostname)
      && !/(?:^|\.)nqf\.qq\.com$/.test(url.hostname)
      && !/(?:^|[?&#])(?:code|token|access_token|skey|p_skey|ticket)=/i.test(value)
  }
  catch {
    return false
  }
}

export function readSnowSettings(raw: string | null): SnowSettings {
  try {
    const data = JSON.parse(raw || '{}')
    if (typeof data?.start === 'string' && typeof data.end === 'string' && validWindow(data)) {
      return {
        enabled: data.enabled === true,
        start: data.start,
        end: data.end,
        url: typeof data.url === 'string' && validCard(data.url) ? data.url : '',
      }
    }
  }
  catch { /* 本地配置损坏时保持关闭。 */ }
  return { ...snowDefaults }
}

export function takeReminder(storage: Storage, key: string, now: number) {
  if (!key || !snowActive(now))
    return false
  const { enabled, start, end } = readSnowSettings(storage.getItem(key))
  const { day, time } = snowTime(now)
  // 单独记账，重新编辑时段和关闭后再开启都不会重置今天的提醒。
  const stamp = `${key}:day`
  if (!enabled || time < start || time >= end || storage.getItem(stamp) === day)
    return false
  storage.setItem(stamp, day)
  return true
}

export function snowRewardStatus(goods: MallGoodsDto[]) {
  const gift = goods.find(item => item.id === 1065)
  if (!gift)
    return '本次商城列表中没有雪乡分享有礼'
  if (gift.limit?.type === 1 && gift.limit.bought > 0 && gift.limit.remaining === 0)
    return '今日已领取'
  if (gift.purchaseStatus === 'share_required')
    return '分享条件尚未达成'
  if (gift.purchaseStatus === 'available' && gift.purchasable && gift.isFree && gift.price.count === 0)
    return '可领取'
  return gift.unavailableReason || '暂不可领取'
}
