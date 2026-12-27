import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import api from '@/api'
import { travelCardAskBlockReason, travelCardGiftBlockReason } from '@/utils/travel-card-actions'
import { useToastStore } from './toast'

/** 川蜀纪行（宠物旅行）前端状态：独立 store，不复用活动中心快照，避免污染既有活动。 */
type ActivityRecord = Record<string, any>

export interface TravelItemDto {
  id: string
  count: string
  name: string
  image: string
  rarity: number
}

/**
 * 游历日记（TravelService.GetDiaries）：每次旅行结束生成一条。
 * 内容里的 <b> / <color=#rrggbb> 已在服务端拆成 segments，前端不碰 v-html。
 */
export interface TravelDiaryDto {
  /** 原始编号，独立于已读状态 */
  diaryId: number
  createdAt: number
  segments: Array<{ text: string, color: string, bold: boolean }>
  /** 去标签纯文本：列表标题用（「我和【非仙】的比熊犬…」） */
  text: string
  city: string
  cityId: string
  secondCity: string
  secondCityId: string
  dogName: string
  dogId: string
  /** 本次旅行的全部奖励 */
  rewards: TravelItemDto[]
  eventIds?: string[]
  /** 「2026年12月11日」 */
  dateText: string
  /** 「晴」 */
  weather: string
  /** 同游好友昵称，单人旅行为空 */
  companionName: string
  /** 有同游好友：界面打「同游」标签 */
  together: boolean
}

export interface TravelCardDto {
  id: string
  name: string
  /** 游戏内文案（Card.desc） */
  desc: string
  rarity: number
  rarityColor: string
  /** 界面显示的星数（Card.star_level） */
  star: number
  /** 解锁消耗的卡牌碎片数（10 / 20 / 60） */
  cost: number
  canExchange: boolean
  isNew: boolean
  count: number
  city: string
  owned: boolean
  image: string
}

/** 好友持有某张明信片的数量（CardBookService.GetFriendCardCounts） */
export interface TravelCardHolderDto {
  uid: string
  count: number
  owned?: boolean
}

export interface TravelCardGiftDto {
  giftId: string
  cardId: string
  senderUid: string
  senderName: string
  createdAt: number
  senderDogId?: string
  companionDogId?: string
  claimSubmitted: boolean
}

export interface TravelTripDto {
  status: number
  dogId: string
  dogName: string
  beginTime: number
  endTime: number
  remainingSec: number
  travelMinutes: number
  inviteCode: string
  food: TravelItemDto | null
  toy: TravelItemDto | null
  remaining: TravelItemDto[]
}

export interface TravelLetterDto {
  /** 1 = 待领取 */
  state: number
  letterId: string
  createdAt: number
  beginTime: number
  dogId: string
  dogName: string
  rewards: Array<{ id: string, count: number, name: string }>
}

/** 已领取信件记录：服务端领完就把这封信从 TravelData.field 9 里删掉，只能本地留档。 */
export interface TravelLetterLogDto {
  /** letterId + createdAt，够防重复 */
  key: string
  letterId: string
  dogName: string
  /** 服务端下发这封信的时间 */
  createdAt: number
  claimedAt: number
  rewards: Array<{ id: string, count: number, name: string }>
}

export interface TravelCollectionDto {
  id: string
  name: string
  desc: string
  effectDesc: string
  rarity: number
  rarityColor: string
  series: string
  image: string
  /** 出自哪个城市（TravelCity.collect_list）：详情里作为「获取途径」 */
  city: string
  /** 获取途径文案，后端已拼好 */
  wayDesc: string
  /** 已收进珍藏室 */
  owned: boolean
  count: number
}

export interface TravelShopDto {
  /** Goods.id，TravelService.BuyGoods 请求的 goods_id */
  goodsId: string
  price: number
  currencyId: string
  currency: string
  cond: string
  /** 每份商品实际给的食物数量 */
  itemCount: number
  /** 单次购买上限（Goods.one_buy_count，实测 99） */
  oneBuyCount: number
}

export interface TravelFoodDto extends TravelItemDto {
  level: number
  /** 稀有度配色（后端从 ItemInfo.rarity_color 带下来，卡片描边用） */
  rarityColor: string
  placeMax: number
  /** 单份时长（分钟），出发时长 = travelMinutes × 份数 */
  travelMinutes: number
  tag: string
  effects: string
  /** 配置里的食物说明（如「有概率去到成都或者都江堰」） */
  desc: string
  unlocked: boolean
  owned: number
  /** 解锁所需旅行等级（服务端档位 + 条件文案） */
  unlockLevel: number
  unlockTitle: string
  unlockValue: string
  /** 单份售价；0 表示不需购买 */
  price: number
  currency: string
  shop: TravelShopDto | null
}

export interface TravelSkillDto {
  id: string
  name: string
  desc: string
}

export interface TravelDogDto {
  id: string
  name: string
  speed: number
  skills: string[]
  /** 技能明细：长见识 / 导航仪 / 不白来 / 伴手礼 */
  skillList: TravelSkillDto[]
  /** 旅行加快百分比（speed / 100） */
  speedBonus: number
  skillDesc: string
  image: string
  /** 已拥有（未拥有的不能选） */
  unlocked: boolean
  /** trip.field 2 的原始状态：0 空闲 / 2 旅行中 / 3 休息中 / 4 疲劳中 */
  state: number
  /** 正在旅行 */
  busy: boolean
  /** 休息中（旅行回来要歇，期间不能出游，界面显示倒计时） */
  resting: boolean
  /** 休息结束时间戳（trip.owned_dogs.field 2），0 表示不在休息 */
  restEndTime: number
  /** 距离休息结束还剩多少秒（服务端按当前时间算好） */
  restRemainingSec: number
  /** 兼容旧字段，恒为 false */
  pendingClaim: boolean
  /** 疲劳中（按好友侧枚举同义处理） */
  fatigued: boolean
  /** 正在农场守护：要先收回才能出游 */
  guarding: boolean
  shop: TravelShopDto | null
}

export interface TravelToyDto extends TravelItemDto {
  type: string
  desc: string
}

export interface TravelCityDto {
  id: string
  name: string
  desc: string
  hidden: boolean
  discovered: boolean
  visitCount: number
  isNew: boolean
  firstDiscoveredAt: number
  eventCardIds?: string[]
  cards: TravelCardDto[]
  /** 地图图标名（img_petTrevelIcon_city0…），已解锁用彩色图 */
  image?: string
  position: { x: number, y: number }
}

export type TravelPlaceInput =
  | { dogId: string, foodId: string, foodCount?: number, toyId?: string, companionUid?: never }
  | { dogId: string, companionUid: string, inviteCode: string }

export interface TravelInviteDto {
  sent?: boolean
  inviteId?: string
  uid: string
  nickname: string
  avatar: string
  level: number
  /** 1=可邀请 3=好友旅行中 4=疲劳中；6 等其它值不等于当前同行，仅按不可邀请处理 */
  state: number
  beginTime: number
  endTime: number
  /** 好友已旅行秒数（界面「旅行中 2时44分」= 该值，不是剩余时间） */
  elapsedSec: number
  remainingSec: number
  /** 收到邀请时：整段行程秒数 / 分钟数（界面「总时长 3.3时」） */
  durationSec: number
  durationMin: number
  inviteCode: string
  inviteUuid?: string
  tripSeq?: string
  invitedAt: number
  gifts: TravelItemDto[]
}

export interface TravelCollectionRewardDto {
  target: number
  item: TravelItemDto
  id: number
  state: 'claimed' | 'claimable' | 'locked' | 'unknown'
}

export interface TravelActivityDto {
  activityId: string
  groupId: string
  title: string
  serverTime: number
  startTime: number
  beginTime?: number
  endTime: number
  active: boolean
  warnings?: string[]
  /** 宠物寄回来的信（TravelData.field 9） */
  letters: TravelLetterDto[]
  /** 文创藏品（旅行纪念第二 tab） */
  collections: TravelCollectionDto[]
  /** 卡牌碎片·川蜀（明信片册顶部持有数） */
  cardChip: {
    id: string
    name: string
    desc: string
    image: string
    count: number
    /** 解锁一张明信片需要的碎片区间（10~60） */
    minCost: number
    maxCost: number
  }
  /** 每日赠送 / 索要剩余次数（GetDailyQuota）；卡册服务不可用时为 null */
  cardQuota: { giveLeft: number, askLeft: number } | null
  /** 仅服务端确认可写协议后开放；缺失时保持只读。 */
  cardCapabilities?: { askCard: boolean, claimGift?: boolean }
  /** available=false 时只保留收到通知的已知赠卡，不视为完整收件箱。 */
  cardInbox?: {
    available: boolean
    protocolSupported: boolean
    gifts: TravelCardGiftDto[]
    requests?: Array<Pick<TravelCardGiftDto, 'giftId' | 'senderUid' | 'senderName' | 'cardId'> & { acceptBlocked?: boolean }>
  }
  /** 钱包余额：1001 金币 / 1004 钻石 / 1005 金豆豆 */
  wallet: { gold: number, diamond: number, goldBean: number }
  trip: TravelTripDto
  initialItems: TravelItemDto[]
  initialItemsPending: boolean
  redDots: { ids: string[], cities: string[], diaries: string[], invitation: boolean }
  settlement: { groups: Array<{ category: number, items: TravelItemDto[] }>, locations: string[][] } | null
  settlePending: boolean
  /** 宠物游历等级 / 当前等级内经验 / 升到下一级所需经验 */
  level: number
  exp: number
  nextLevelExp: number
  /** 当前等级解锁的宠物特长 */
  levelSkills: TravelSkillDto[]
  /** 当前守护中的宠物犬 id；非空时对应狗要先收回才能出游 */
  guardDogId: string
  dogs: TravelDogDto[]
  foods: TravelFoodDto[]
  toys: TravelToyDto[]
  cities: TravelCityDto[]
  collection: {
    total: number
    owned: number
    cards: TravelCardDto[]
    rewards: TravelCollectionRewardDto[]
  }
  /** 游历日记（每次旅行结束一条，按时间倒序） */
  diaries: TravelDiaryDto[]
  /** 宠物寄信的信纸模板（与日记无关，只是文案表） */
  letterTemplates: Array<{ id: string, content: string, rewards: string }>
  bagAvailable?: boolean
  cardBookAvailable?: boolean
  guardAvailable?: boolean
  invites: {
    sentAvailable?: boolean
    receivedAvailable?: boolean
    sent: TravelInviteDto[]
    received: TravelInviteDto[]
    inviteCode: string
    tripUuid?: string
    /** 仅统计身份明确的同行者 */
    companionCount: number
    /** 正在同游的好友，仅来自 TravelData.f11 的身份明确条目 */
    companions: Array<{ uid: string, nickname: string, avatar: string }>
    alreadyCompanion: boolean
    /** 出发后 60 分钟内可邀请 */
    inviteWindowSec: number
    inviteDeadline: number
    inviteOpen: boolean
  }
}

export interface TravelPassTierDto {
  id: number
  state: number
  freeRewards: TravelItemDto[]
  freeClaimed: boolean
  /** 进阶奖励 */
  rewards: TravelItemDto[]
  conditions: Array<{ type: string, current: number, target: number, reached: boolean }>
}

export interface TravelPassDto {
  activityId: string
  title: string
  serverTime?: number
  startTime?: number
  endTime: number
  active?: boolean
  warnings?: string[]
  unlocked: boolean
  costs: TravelItemDto[]
  progress: number
  achievedTier?: number
  tiers: TravelPassTierDto[]
  claimable: number[]
}

function payload<T>(response: any): T {
  if (!response?.data?.ok)
    throw new Error(response?.data?.error || '请求失败')
  return response.data.data as T
}

function failMessage(error: unknown): string {
  const value = (error as ActivityRecord)?.response as ActivityRecord | undefined
  const data = (value?.data ?? {}) as ActivityRecord
  const message = String(data.error || (error as Error)?.message || '请求失败').trim()
  // 服务端原始业务原因最清楚：兜底文案没信息量时直接用它，否则拼在后面
  const detail = String(data.errorDetail || '').trim()
  if (!detail || detail === message)
    return message
  if (/^(活动操作失败|请求失败)/.test(message))
    return detail
  return `${message}：${detail}`
}

export const useTravelStore = defineStore('travel', () => {
  const activity = ref<TravelActivityDto | null>(null)
  const pass = ref<TravelPassDto | null>(null)
  const loading = ref(false)
  const passLoading = ref(false)
  const passError = ref('')
  const error = ref('')
  /** 操作成功/失败都走全局 toast，自动消失，不在页面里常驻 */
  const toast = useToastStore()
  const pending = ref<Record<string, boolean>>({})
  const loadedAccountId = ref('')
  /** 已领信件记录：服务端领完就从 TravelData.field 9 删掉，只能自己在本地留档 */
  const letterLog = ref<TravelLetterLogDto[]>([])
  /** 好友持卡：按 cardId 缓存在前端，索要面板打开时查一次 */
  const cardHolders = ref<Record<string, TravelCardHolderDto[]>>({})
  const cardHolderErrors = ref<Record<string, string>>({})
  let sequence = 0
  let travelAccount = ''
  let accountRevision = 0
  let holderSequence = 0
  let loadController = new AbortController()
  let passSequence = 0

  const LETTER_LOG_LIMIT = 30
  function letterLogKey(accountId: string) {
    return `chuanshu:letter-log:${accountId}`
  }
  function readLetterLog(accountId: string): TravelLetterLogDto[] {
    try {
      const raw = localStorage.getItem(letterLogKey(accountId))
      const rows = raw ? JSON.parse(raw) : []
      return Array.isArray(rows) ? rows.filter((row: any) => row && row.key) : []
    }
    catch {
      return []
    }
  }
  function writeLetterLog(accountId: string, rows: TravelLetterLogDto[]) {
    try {
      localStorage.setItem(letterLogKey(accountId), JSON.stringify(rows.slice(0, LETTER_LOG_LIMIT)))
    }
    catch {
      // 隐私模式下写不进去不影响领取本身
    }
  }

  /** 旅行中以狗的实际状态为准；status 是行程序号（1/2），不能当状态枚举用 */
  const tripRunning = computed(() => !!activity.value?.dogs.some(dog => dog.busy))
  /** 归家后弹出的「游历结算」待领：对应 ClaimSettle */
  const settlePending = computed(() => activity.value?.settlePending === true)
  const claimableCount = computed(() => pass.value?.claimable.length || 0)

  function mark(key: string, value: boolean) {
    pending.value = { ...pending.value, [key]: value }
  }

  /** 选择账号与发起请求分开：面板隐藏时也能立刻隔离旧账号回包。 */
  function selectAccount(accountId: string) {
    const id = String(accountId || '').trim()
    if (travelAccount === id)
      return
    travelAccount = id
    accountRevision++
    sequence++
    holderSequence++
    loadController.abort()
    activity.value = null
    loadedAccountId.value = ''
    loading.value = false
    error.value = ''
    pending.value = {}
    letterLog.value = []
    cardHolders.value = {}
    cardHolderErrors.value = {}
  }

  function cancelLoad() {
    sequence++
    loadController.abort()
    loading.value = false
  }

  async function load(accountId: string, force = false) {
    const id = String(accountId || '').trim()
    selectAccount(id)
    if (!force && loadedAccountId.value === id && activity.value)
      return true
    const version = ++sequence
    loadController.abort()
    loadController = new AbortController()
    loading.value = !!id
    error.value = ''
    if (!id)
      return false
    try {
      const response = await api.get('/api/activity-center/travel', {
        headers: { 'x-account-id': id },
        timeout: 90000,
        skipErrorToast: true,
        signal: loadController.signal,
      } as any)
      if (version !== sequence)
        return false
      activity.value = payload<TravelActivityDto>(response)
      holderSequence++
      cardHolders.value = {}
      cardHolderErrors.value = {}
      loadedAccountId.value = id
      letterLog.value = readLetterLog(id)
      return true
    }
    catch (loadError) {
      if (version === sequence)
        error.value = failMessage(loadError)
      return false
    }
    finally {
      if (version === sequence)
        loading.value = false
    }
  }

  let passAccountId = ''
  async function loadPass(accountId: string) {
    const id = String(accountId || '').trim()
    const version = ++passSequence
    if (passAccountId !== id)
      pass.value = null
    passAccountId = id
    passLoading.value = !!id
    passError.value = ''
    if (!id)
      return false
    try {
      const response = await api.get('/api/activity-center/travel/pass', {
        headers: { 'x-account-id': id },
        timeout: 45000,
        skipErrorToast: true,
      } as any)
      if (version !== passSequence)
        return false
      pass.value = payload<TravelPassDto>(response)
      return true
    }
    catch (loadError) {
      if (version === passSequence)
        passError.value = failMessage(loadError)
      return false
    }
    finally {
      if (version === passSequence)
        passLoading.value = false
    }
  }

  async function mutate<T>(key: string, request: () => Promise<T>, reload: () => Promise<unknown>, onError?: (error: any) => void) {
    if (pending.value[key])
      return null
    mark(key, true)
    const account = travelAccount
    const revision = accountRevision
    try {
      const result = await request()
      if (account === travelAccount && revision === accountRevision)
        await reload()
      return revision === accountRevision ? result : null
    }
    catch (mutationError) {
      // 失败原因直接走 toast，描述清楚即可，不在页面里留常驻红条
      if (revision === accountRevision) {
        toast.error(failMessage(mutationError))
        onError?.(mutationError)
      }
      return null
    }
    finally {
      if (revision === accountRevision)
        mark(key, false)
    }
  }

  function clearReminders(id: string, section: string) {
    const snapshot = activity.value
    if (!snapshot?.active || loadedAccountId.value !== id || !id)
      return
    return mutate('reminders', async () => {
      const response = await api.post('/api/activity-center/travel/reminders/view', { section }, {
        headers: { 'x-account-id': id }, timeout: 30000, skipErrorToast: true,
      } as any)
      const dots = payload<TravelActivityDto['redDots']>(response)
      if (snapshot === activity.value) {
        snapshot.redDots = dots
        for (const city of snapshot.cities)
          city.isNew = dots.cities.includes(city.id)
      }
      return dots
    }, async () => {})
  }

  function place(accountId: string, input: TravelPlaceInput) {
    const id = String(accountId || '')
    return mutate('place', async () => {
      const response = await api.post('/api/activity-center/travel/place', input, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      const result = payload<TravelTripDto>(response)
      const extra = 'foodCount' in input && input.foodCount && input.foodCount > 1 ? `（${input.foodCount} 份食物）` : ''
      toast.success(input.companionUid ? '已与好友结伴出发' : `已出发，宠物开始旅行${extra}`)
      return result
    }, () => load(id, true))
  }

  function sendInvite(accountId: string, uid: string) {
    const id = String(accountId || '')
    return mutate('invite', async () => {
      const response = await api.post('/api/activity-center/travel/invite/send', { uid }, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      const result = payload<{ inviteCode: string, expireMinutes: number, note?: string }>(response)
      if (result.note)
        toast.success(result.note)
      else
        toast.success('邀请已发出')
      return result
    }, () => load(id, true))
  }

  function claimPass(accountId: string) {
    const id = String(accountId || '')
    if (!id || id !== passAccountId || passLoading.value || !pass.value?.active || !pass.value.claimable.length)
      return Promise.resolve(null)
    return mutate('claimPass', async () => {
      const response = await api.post('/api/activity-center/travel/pass/claim', {}, {
        headers: { 'x-account-id': id },
        timeout: 45000,
        skipErrorToast: true,
      } as any)
      const result = payload<{ claimed: number[], rewards: TravelItemDto[] }>(response)
      if (id === passAccountId) {
        const summary = result.rewards.map(item => `${item.name || `物品 #${item.id}`} ×${item.count}`)
        const count = result.claimed.length ? ` ${result.claimed.length} 档` : ''
        toast.success(`已领取${count}${summary.length ? `：${summary.slice(0, 3).join('、')}${summary.length > 3 ? ' 等' : ''}` : ''}`)
      }
      return result
    }, async () => {
      if (id === passAccountId)
        await loadPass(id)
    }, () => {
      if (id === passAccountId)
        void loadPass(id)
    })
  }

  /** 收回守护中的宠物犬（DogService.WithdrawDog，空请求），收回后才能去旅行。 */
  function withdrawGuardDog(accountId: string) {
    const id = String(accountId || '')
    return mutate('withdrawDog', async () => {
      const response = await api.post('/api/activity-center/travel/dog/withdraw', {}, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      const result = payload<{ ok: boolean, dogId: string }>(response)
      toast.success(result.dogId ? '宠物已收回，可以出门旅行了' : '已收回守护宠物')
      return result
    }, () => load(id, true))
  }

  /**
   * 启用看护（DogService.DeployDog）。守护与旅行只对同一只狗互斥：
   * 另一只狗在旅途中也能给这只狗启用看护，所以这里不做旅行前置判断。
   */
  function deployGuardDog(accountId: string, dogId: string) {
    const id = String(accountId || '')
    return mutate('deployDog', async () => {
      const response = await api.post('/api/activity-center/travel/dog/deploy', { dogId }, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      const result = payload<{ ok: boolean, dogId: string, name?: string }>(response)
      toast.success(`${result.name || '宠物'} 已开始看护，可随时收回`)
      return result
    }, () => load(id, true))
  }

  /**
   * 领取游历结算（TravelService.ClaimSettle，空请求）。
   * 归家后以本次结算回执为准；快照和日记均是同一份奖励的展示。
   */
  function claimSettle(accountId: string) {
    const id = String(accountId || '')
    return mutate('claimSettle', async () => {
      const response = await api.post('/api/activity-center/travel/settle/claim', {}, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      const result = payload<{ ok: boolean, settlement?: TravelActivityDto['settlement'], alreadyClaimed?: boolean }>(response)
      // 服务端说这份结算已经领过时，别再提示「已领取奖励」，直接把状态刷掉即可
      if (result?.alreadyClaimed)
        toast.info('游历结算此前已领取，已刷新状态')
      else {
        const loot = result.settlement?.groups.flatMap(group => group.items).map(item => `${item.name || item.id} ×${item.count}`)
        toast.success(loot?.length ? `游历结算：${loot.join('、')}` : '已领取游历结算奖励')
      }
      return result
    }, async () => {
      await load(id, true)
      if (travelAccount === id && passAccountId === id && pass.value?.active)
        await loadPass(id)
    }, (error) => {
      // 服务端说「没有可领取的结算」时，重读状态把可能已过期的结算卡片收起来
      if (/1049013|没有可领取的结算/.test(failMessage(error)))
        void load(id, true)
    })
  }

  /** 领到的奖励写进本地记录：奖励 id/count 来自服务端回包，名字用待领信件里的对应项 */
  function rememberLetterClaim(accountId: string, letter: TravelLetterDto, rewards: TravelLetterLogDto['rewards']) {
    const key = `${letter.letterId}-${letter.createdAt}`
    const rows = readLetterLog(accountId).filter(row => row.key !== key)
    rows.unshift({
      key,
      letterId: letter.letterId,
      dogName: letter.dogName,
      createdAt: letter.createdAt,
      claimedAt: Math.floor(Date.now() / 1000),
      rewards,
    })
    letterLog.value = rows.slice(0, LETTER_LOG_LIMIT)
    writeLetterLog(accountId, letterLog.value)
  }

  /** 领取宠物寄回的信件奖励（TravelService.ClaimLetter）。 */
  function claimLetter(accountId: string) {
    const id = String(accountId || '')
    return mutate('claimLetter', async () => {
      // 领之前先记下这封信：服务端领完就删，之后再读不到信纸与狗名
      const letter = activity.value?.letters.find(row => row.state === 1) || null
      const response = await api.post('/api/activity-center/travel/letter/claim', {}, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      const result = payload<{ ok: boolean, rewards: Array<{ id: string, count: number }> }>(response)
      // 回包只给 id+count，名字从待领信件的 rewards 里按 id 反查，不假定是金豆
      const rewards = (result.rewards || []).map(item => ({
        ...item,
        name: letter?.rewards.find(row => row.id === item.id)?.name || '',
      }))
      const gained = rewards.map(item => `${item.name || '道具'} ×${item.count}`).join('、')
      toast.success(rewards.length ? `已领取信件奖励：${gained}` : '已领取信件')
      if (letter)
        rememberLetterClaim(id, letter, rewards)
      return result
    }, () => load(id, true))
  }

  function writeCard(id: string, key: string, action: string, body: Record<string, unknown>, message: (result: { skipped?: boolean, rewards?: TravelItemDto[] }) => string) {
    if (!id || id !== travelAccount || loadedAccountId.value !== id || loading.value || error.value
      || !activity.value?.active || activity.value.cardBookAvailable !== true)
      return Promise.resolve(null)
    const revision = accountRevision
    return mutate(key, async () => {
      const response = await api.post(`/api/activity-center/travel/card/${action}`, body, {
        headers: { 'x-account-id': id }, skipErrorToast: true,
      } as any)
      const result = payload<{ skipped?: boolean, rewards?: TravelItemDto[] }>(response)
      if (revision === accountRevision)
        toast.success(message(result))
      return result
    }, () => load(id, true), () => {
      // 同意索要即使收到 1050009 也可能改变库存，只重读，绝不重发。
      void load(id, true)
    })
  }

  function unlockCard(id: string, cardId: string) {
    const card = activity.value?.collection.cards.find(row => row.id === cardId)
    if (!activity.value?.bagAvailable || !card?.canExchange || card.owned || !(card.cost > 0 && activity.value.cardChip.count >= card.cost))
      return Promise.resolve(null)
    return writeCard(id, 'unlockCard', 'unlock', { cardId }, () => `已用 ${card.cost} 个碎片解锁「${card.name}」`)
  }

  function giftCard(id: string, cardId: string, targetUid: string) {
    const card = activity.value?.collection.cards.find(row => row.id === cardId)
    if (!card || travelCardGiftBlockReason(activity.value, card) || !targetUid || !cardHolders.value[cardId]?.some(row => row.uid === targetUid))
      return Promise.resolve(null)
    return writeCard(id, 'giftCard', 'gift', { cardId, targetUid }, () => `已赠送「${card.name}」×1`)
  }

  function respondCard(id: string, giftId: string, accept: boolean) {
    const entry = activity.value?.cardInbox?.requests?.find(row => row.giftId === giftId)
    const card = activity.value?.collection.cards.find(row => row.id === entry?.cardId)
    if (!entry || (accept && (entry.acceptBlocked || travelCardGiftBlockReason(activity.value, card))))
      return Promise.resolve(null)
    return writeCard(id, 'respondCard', 'respond', { giftId, accept }, () => accept ? '已同意好友索要' : '已拒绝好友索要')
  }

  function clearNewCards(id: string) {
    const cardIds = activity.value?.collection.cards.filter(card => card.isNew && card.owned).map(card => card.id)
    if (!cardIds?.length)
      return Promise.resolve(null)
    return writeCard(id, 'clearNewCards', 'clear-new', { cardIds }, () => '新卡已标记为已读')
  }

  function claimCardRewards(id: string) {
    if (!activity.value?.collection.rewards.some(row => row.state === 'claimable'))
      return Promise.resolve(null)
    return writeCard(id, 'claimCardRewards', 'rewards/claim', {}, (result) => {
      if (result.skipped)
        return '当前没有可领取的搜集奖励'
      const items = result.rewards?.map(item => `${item.name || '道具'} ×${item.count}`).join('、')
      return items ? `已领取 ${items}` : '搜集奖励已领取'
    })
  }

  /** 好友持卡数量（只读查询，不消耗索要次数） */
  function loadCardHolders(accountId: string, cardId: string) {
    const id = String(accountId || '')
    if (!id || id !== travelAccount || !activity.value?.active || loading.value || error.value)
      return Promise.resolve(null)
    const key = String(cardId || '')
    if (!key || pending.value[`cardHolders:${key}`])
      return Promise.resolve(null)
    const revision = accountRevision
    const token = ++holderSequence
    cardHolderErrors.value = { ...cardHolderErrors.value, [key]: '' }
    // 同一张卡重读时旧缓存不能继续作为写入前置条件。
    const cache = { ...cardHolders.value }
    delete cache[key]
    cardHolders.value = cache
    return mutate(`cardHolders:${key}`, async () => {
      const response = await api.get('/api/activity-center/travel/card/holders', {
        params: { cardId: key },
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      const data = payload<{ selfCount: number, holders: TravelCardHolderDto[], recipients?: TravelCardHolderDto[] }>(response)
      if (!Array.isArray(data?.holders))
        throw new Error('好友持卡列表读取失败，请重试')
      const own = activity.value?.collection.cards.find(card => card.id === key)?.owned
      const rows = own && Array.isArray(data.recipients) ? data.recipients : data.holders
      if (revision !== accountRevision || token !== holderSequence)
        return null
      cardHolders.value = { ...cardHolders.value, [key]: rows }
      return rows
    }, async () => {}, (err) => {
      if (revision === accountRevision && token === holderSequence)
        cardHolderErrors.value = { ...cardHolderErrors.value, [key]: failMessage(err) }
    })
  }

  /** 索卡只使用已确认的名单、额度与写入能力，不乐观扣次数或伪造收录状态。 */
  function askCard(accountId: string, cardId: string, uid: string) {
    const id = String(accountId || '').trim()
    const card = activity.value?.collection.cards.find(row => row.id === cardId)
    const holder = cardHolders.value[cardId]?.find(row => row.uid === uid)
    if (!id || id !== travelAccount || loadedAccountId.value !== id || travelCardAskBlockReason(activity.value, card || null, holder, {
      disabled: loading.value || !!error.value,
      holdersKnown: Array.isArray(cardHolders.value[cardId]),
      holdersLoading: pending.value[`cardHolders:${cardId}`],
      holderError: cardHolderErrors.value[cardId],
      pending: pending.value.askCard,
    }))
      return Promise.resolve(null)
    const revision = accountRevision
    return mutate('askCard', async () => {
      const response = await api.post('/api/activity-center/travel/card/request', { cardId, targetUid: uid }, {
        headers: { 'x-account-id': id }, skipErrorToast: true,
      } as any)
      const result = payload<{ ok: boolean, cardId: string, targetUid: string }>(response)
      if (revision === accountRevision)
        toast.success('索卡请求已发出，等待好友赠送')
      return result
    }, () => load(id, true), () => {
      if (revision === accountRevision) {
        activity.value!.cardQuota = null
        void load(id, true)
      }
    })
  }

  /** 手动领取好友赠卡；claimSubmitted 用于避免重复提交，以新快照确认入册状态。 */
  function claimCardGift(accountId: string, giftId: string) {
    const id = String(accountId || '').trim()
    const gift = activity.value?.cardInbox?.gifts.find(row => row.giftId === giftId)
    if (!id || id !== travelAccount || loadedAccountId.value !== id || loading.value || error.value
      || !activity.value?.active || activity.value.cardBookAvailable !== true
      || activity.value.cardCapabilities?.claimGift !== true || !gift || gift.claimSubmitted
      || !gift.giftId || pending.value[`claimGift:${gift.giftId}`])
      return Promise.resolve(null)
    return mutate(`claimGift:${gift.giftId}`, async () => {
      const response = await api.post('/api/activity-center/travel/card/claim', { giftId: gift.giftId }, {
        headers: { 'x-account-id': id }, skipErrorToast: true,
      } as any)
      const result = payload<{ ok: true, giftId: string, cardId: string, confirmed: boolean, card: unknown | null }>(response)
      toast.success(result.confirmed ? '赠卡已确认收录，卡册已刷新' : '已提交领取，卡册尚未确认；不会重复提交')
      return result
    }, () => load(id, true), () => {
      void load(id, true)
    })
  }

  /**
   * 行囊食物购买（TravelService.BuyGoods）。
   * 成功后整页刷新：背包库存、钱包余额、旅行进度都由 GetTravelInfo 重新下发。
   */
  function buyFood(accountId: string, input: { goodsId: string, count: number }) {
    const id = String(accountId || '')
    const goods = activity.value?.foods.find(food => String(food.shop?.goodsId) === String(input.goodsId))
    if (!goods || String(goods.shop?.currencyId) === '1004' || goods.currency === '钻石') {
      toast.error(goods ? '钻石消费已禁用' : '商品未在当前旅行目录中')
      return Promise.resolve(null)
    }
    return mutate('buyFood', async () => {
      const response = await api.post('/api/activity-center/travel/food/buy', {
        goodsId: input.goodsId,
        count: input.count,
      }, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      const result = payload<{
        ok: boolean
        goodsId: string
        count: number
        gained: Array<{ id: string, count: number, name: string }>
      }>(response)
      const gained = (result.gained || [])
        .map(item => `${item.name || '道具'} ×${item.count}`)
        .join('、')
      toast.success(gained ? `已购买并放入行囊：${gained}` : '已购买并放入行囊')
      return result
    }, () => load(id, true))
  }

  function claimInitial(accountId: string) {
    const id = String(accountId || '')
    return mutate('initial', async () => {
      const response = await api.post('/api/activity-center/travel/initial/claim', {}, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      const result = payload<TravelTripDto>(response)
      toast.success('已领取初始道具')
      return result
    }, () => load(id, true))
  }

  return {
    activity,
    pass,
    loading,
    passLoading,
    passError,
    error,
    pending,
    loadedAccountId,
    /** 已领信件记录（本地留档，按账号隔离） */
    letterLog,
    /** 好友持卡缓存（cardId → 好友列表） */
    cardHolders,
    cardHolderErrors,
    tripRunning,
    settlePending,
    claimableCount,
    load,
    selectAccount,
    cancelLoad,
    loadPass,
    clearReminders,
    place,
    sendInvite,
    claimPass,
    claimInitial,
    claimLetter,
    claimSettle,
    buyFood,
    unlockCard,
    loadCardHolders,
    askCard,
    giftCard,
    respondCard,
    claimCardRewards,
    clearNewCards,
    claimCardGift,
    withdrawGuardDog,
    deployGuardDog,
  }
})
