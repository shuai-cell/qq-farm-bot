export type SnowShareStatus = 'missing' | 'waiting_share' | 'claimable' | 'claimed' | 'blocked' | 'unknown'

export interface SnowShareLimit {
  bought: number
  max: number
  remaining: number | null
}

export interface SnowShareReward {
  id: number
  count: number
  name: string
  image: string
}

export interface SnowShareFlowState {
  status: SnowShareStatus
  goodsId: number
  shareId: number
  shareStatus: number
  shareFreeCount: number
  shareOnly: boolean
  isFree: boolean
  price: number | null
  limit: SnowShareLimit | null
  rewards: SnowShareReward[]
  message: string
}

type RecordValue = Record<string, unknown>

const STATUSES = new Set<SnowShareStatus>(['missing', 'waiting_share', 'claimable', 'claimed', 'blocked', 'unknown'])

function record(value: unknown): RecordValue {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {}
}

function integer(value: unknown, fallback = 0) {
  const result = Number(value)
  return Number.isSafeInteger(result) && result >= 0 ? result : fallback
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeLimit(value: unknown): SnowShareLimit | null {
  const source = record(value)
  if (Object.keys(source).length === 0)
    return null
  const bought = integer(source.bought)
  const max = integer(source.max)
  const remaining = source.remaining === null ? null : integer(source.remaining, Math.max(0, max - bought))
  return { bought, max, remaining }
}

function normalizePrice(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0)
    return value
  const count = record(value).count
  return typeof count === 'number' && Number.isFinite(count) && count >= 0 ? count : null
}

function normalizeRewards(value: unknown): SnowShareReward[] {
  if (!Array.isArray(value))
    return []
  return value.map((item) => {
    const source = record(item)
    return {
      id: integer(source.id),
      count: integer(source.count),
      name: text(source.name),
      image: text(source.image),
    }
  }).filter(item => item.id > 0 || item.name)
}

export function normalizeSnowShareFlowState(input: unknown): SnowShareFlowState {
  const root = record(input)
  const nested = record(root.state)
  const nestedShare = record(nested.share)
  const directShare = record(root.share)
  const source = { ...nested, ...root, ...directShare, ...nestedShare }
  const rawStatus = text(source.status)
  const status = STATUSES.has(rawStatus as SnowShareStatus) ? rawStatus as SnowShareStatus : 'unknown'
  return {
    status,
    goodsId: integer(source.goodsId),
    shareId: integer(source.shareId),
    shareStatus: integer(source.shareStatus),
    shareFreeCount: integer(source.shareFreeCount),
    shareOnly: source.shareOnly === true,
    isFree: source.isFree === true,
    price: normalizePrice(source.price),
    limit: normalizeLimit(source.limit),
    rewards: normalizeRewards(source.rewards),
    message: text(source.message),
  }
}

export function snowShareStatusLabel(state: SnowShareFlowState | null) {
  if (!state)
    return '尚未获取分享资格'
  if (state.message)
    return state.message
  return ({
    missing: '未找到雪乡分享礼',
    waiting_share: '请先完成分享，再刷新资格',
    claimable: '可以领取分享礼',
    claimed: '分享礼已领取',
    blocked: '当前账号暂不可领取',
    unknown: '分享资格状态未知，请刷新',
  } satisfies Record<SnowShareStatus, string>)[state.status]
}

export function canClaimSnowShare(state: SnowShareFlowState | null) {
  return state?.status === 'claimable' && state.goodsId === 1065
}

export function snowShareClaimDisabledReason(state: SnowShareFlowState | null, running: boolean, active: boolean) {
  if (!running)
    return '账号未运行'
  if (!active)
    return '活动已结束'
  if (!state)
    return '请先刷新资格'
  if (state.status === 'claimable' && state.goodsId !== 1065)
    return '当前商品不是雪乡分享礼'
  if (canClaimSnowShare(state))
    return ''
  if (state.status === 'waiting_share')
    return '请先完成分享'
  return snowShareStatusLabel(state)
}
