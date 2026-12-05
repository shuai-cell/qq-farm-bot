import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { useAccountStore } from '@/stores/account'

export interface SweetPotatoAction {
  enabled: boolean
  available: boolean
  availabilityKnown: boolean
  reason?: string
}
export interface SweetPotatoCatalogEntry { index: number, itemId: string | null, name: string, nameKnown: boolean, price: string, status: number, statusMeaningKnown?: boolean, exchangeable: boolean, limit: string, limitMeaning?: string, totalLimit?: string, exchangedCount?: string, remainingCount?: string | null, remainingCountKnown?: boolean, exchangedToday: string, field6?: string, field7?: string, image: string }
export interface SweetPotatoRecord { timestamp: number | string, gid: string, count: string, total: string, name: string, avatar: string, level: number, commission: string }
export interface SweetPotatoSnapshot {
  activityId: string
  title: string
  serverTime: number
  startTime: number
  endTime: number
  active: boolean
  groupFound: boolean
  queryState: null | {
    basePrice?: string
    bonusPrice?: string
    price?: string
    remaining?: string | null
    canSell?: boolean | null
    shopGid: string
    shopName: string
    shopAvatarUrl: string
    todayPrice?: string
    ownShop?: boolean
  }
  daily?: { seedClaimed?: boolean, shared?: boolean, canClaimSeed?: boolean, canShare?: boolean }
  seed?: { itemId?: string, balance?: string | null, balanceKnown?: boolean }
  sweetPotato?: { itemId?: string, balance?: string | null, balanceKnown?: boolean }
  luckCoin?: { itemId?: string, balance?: string | null, balanceKnown?: boolean }
  actions?: Record<'claimSeed' | 'share' | 'sell' | 'exchange' | 'claimCommission', SweetPotatoAction>
  catalog: SweetPotatoCatalogEntry[]
  commission?: { pending: string, claimable: boolean }
  bulletin: null | { id: string, title: string, content: string, imageUrl: string, startTime: string, endTime: string }
  items: Array<{ id: string, name: string, count: string, image: string }>
  lands: Array<{ id: string, unlocked: boolean, plant?: { id: string, name: string, fruitId: string, fruitName?: string, fruitCount: string, remainingFruit?: string, mature: boolean, activityCrop?: boolean } | null }>
  summary: { bagItemKinds: number, plantedLands: number, matureLands: number }
  evidence: { groupId: string, mainId: string, secondaryId: string, bulletinId: string, capturedPlantSeedId: string, capturedPlantReplyId: string, capturedPlantReplyName: string, capturedFruitId: string, capturedHoneyItemId: string, attribution: string }
  errors?: Record<string, string | null>
}

const ENDPOINT = '/api/activity-center/sweet-potato'
const decimal = (value: unknown) => typeof value === 'string' && /^\d+$/.test(value)
function validCatalog(value: unknown): value is SweetPotatoCatalogEntry[] {
  return Array.isArray(value) && value.every(item => item && Number.isSafeInteger(item.index) && item.index > 0
    && decimal(item.price) && decimal(item.limit) && typeof item.exchangeable === 'boolean'
    && (item.remainingCount == null || decimal(item.remainingCount))
    && (item.totalLimit === undefined || decimal(item.totalLimit))
    && (item.exchangedCount === undefined || decimal(item.exchangedCount)))
}
function remainingCount(item: SweetPotatoCatalogEntry): string | null {
  if (item.remainingCountKnown === true) return decimal(item.remainingCount) ? item.remainingCount! : null
  if (decimal(item.remainingCount)) return item.remainingCount!
  // Older API DTOs do not distinguish a cap from remaining inventory.
  return null
}
function validSnapshot(value: any): value is SweetPotatoSnapshot {
  return !!value && typeof value === 'object' && typeof value.active === 'boolean'
    && ['serverTime', 'startTime', 'endTime'].every(key => typeof value[key] === 'number' && Number.isFinite(value[key]))
    && Array.isArray(value.items) && Array.isArray(value.lands) && validCatalog(value.catalog)
}

export const useSweetPotatoStore = defineStore('sweet-potato', () => {
  const accountStore = useAccountStore()
  const snapshot = ref<SweetPotatoSnapshot | null>(null)
  const accountId = ref('')
  const loading = ref(false)
  const loaded = ref(false)
  const error = ref('')
  const pending = ref('')
  const lastResult = ref<{ action: string, message: string, result?: unknown } | null>(null)
  const catalog = ref<SweetPotatoCatalogEntry[]>([])
  const records = ref<SweetPotatoRecord[]>([])
  const catalogLoading = ref(false)
  const recordsLoading = ref(false)
  const catalogError = ref('')
  const recordsError = ref('')
  const catalogUpdatedAt = ref(0)
  const catalogStale = ref(true)
  const loadingExtras = computed(() => catalogLoading.value || recordsLoading.value)
  const extrasError = computed(() => catalogError.value || recordsError.value)
  let generation = 0
  let mutationVersion = 0
  let inFlight: Promise<boolean> | null = null
  let catalogFlight: Promise<boolean> | null = null
  let recordsFlight: Promise<boolean> | null = null
  const selectedId = () => String(accountStore.currentAccountId || accountStore.currentAccount?.id || '')
  const current = computed(() => !!accountId.value && accountId.value === selectedId())
  const options = (id: string) => ({ headers: { 'x-account-id': id }, skipErrorToast: true } as any)
  const matches = (id: string, version: number) => generation === version && accountId.value === id && selectedId() === id

  function selectAccount(id: string) {
    if (accountId.value === id) return
    generation++
    mutationVersion++
    accountId.value = id
    snapshot.value = null
    catalog.value = []
    records.value = []
    catalogError.value = ''
    recordsError.value = ''
    catalogLoading.value = false
    recordsLoading.value = false
    catalogUpdatedAt.value = 0
    catalogStale.value = true
    loaded.value = false
    loading.value = false
    pending.value = ''
    lastResult.value = null
    error.value = ''
    inFlight = catalogFlight = recordsFlight = null
  }
  function clear() { selectAccount('') }
  function applyCatalog(goods: SweetPotatoCatalogEntry[]) {
    catalog.value = goods
    catalogStale.value = false
    catalogError.value = ''
    catalogUpdatedAt.value = Date.now()
    if (snapshot.value) snapshot.value.catalog = goods
  }
  function applySnapshot(incoming: SweetPotatoSnapshot) {
    snapshot.value = incoming
    if (incoming.errors?.catalog) {
      catalogError.value = incoming.errors.catalog
      catalogStale.value = true
      incoming.catalog = catalog.value
    } else applyCatalog(incoming.catalog)
    loaded.value = true
  }
  async function refresh(id: string, force = false, allowPending = false): Promise<boolean> {
    const target = String(id || '').trim()
    if (!target) { selectAccount(''); return false }
    if (selectedId() !== target) return false
    if (target !== accountId.value) selectAccount(target)
    if (pending.value && !allowPending) return false
    if (loading.value) return inFlight || false
    if (!force && snapshot.value && !snapshot.value.active) return true
    const requestGeneration = generation
    const revision = mutationVersion
    loading.value = true
    error.value = ''
    const request = (async () => {
      try {
        // A full snapshot supersedes a catalog query; never let them overwrite one another out of order.
        if (catalogFlight) await catalogFlight
        if (!matches(target, requestGeneration) || revision !== mutationVersion) return false
        const response = await api.get(ENDPOINT, options(target))
        if (!matches(target, requestGeneration) || revision !== mutationVersion) return false
        if (!response.data?.ok) throw new Error(getApiErrorMessage(response.data, '获取以薯换福状态失败'))
        const incoming = response.data.data
        if (!validSnapshot(incoming)) throw new Error('服务端活动快照结构无效，请稍后重试')
        applySnapshot(incoming)
        return true
      } catch (cause) {
        if (matches(target, requestGeneration) && revision === mutationVersion) {
          error.value = getApiErrorMessage(cause, '获取以薯换福状态失败')
          catalogStale.value = true
        }
        return false
      } finally {
        if (matches(target, requestGeneration)) loading.value = false
      }
    })()
    inFlight = request
    const result = await request
    if (inFlight === request) inFlight = null
    return result
  }
  async function loadCatalog(afterSuccessfulExchange = false, force = false): Promise<boolean> {
    const target = accountId.value
    const exchangeRefreshAllowed = afterSuccessfulExchange && pending.value === 'exchange'
    if (!target || !current.value || (pending.value && !exchangeRefreshAllowed) || !snapshot.value?.active) return false
    if (catalogFlight) {
      if (!force) return catalogFlight
      await catalogFlight
      if (!current.value || accountId.value !== target || (pending.value && !exchangeRefreshAllowed)) return false
    }
    if (loading.value) {
      const result = await inFlight
      return !!result && current.value && !catalogStale.value
    }
    const requestGeneration = generation
    const revision = mutationVersion
    catalogLoading.value = true
    catalogError.value = ''
    const request = (async () => {
      try {
        const response = await api.get(`${ENDPOINT}/catalog`, options(target))
        if (!matches(target, requestGeneration) || revision !== mutationVersion) return false
        if (!response.data?.ok) throw new Error(getApiErrorMessage(response.data, '读取兑换目录失败'))
        const data = response.data.data
        if (!validCatalog(data?.goods) || (data.balance != null && !decimal(data.balance))) throw new Error('兑换目录结构无效，请刷新重试')
        const goods = data.goods.map((item: SweetPotatoCatalogEntry) => {
          if (item.remainingCountKnown !== true || !decimal(item.remainingCount)) return item
          const remainingLimit = BigInt(item.remainingCount!).toString()
          return { ...item, totalLimit: item.totalLimit || item.limit, remainingCount: remainingLimit,
            remainingCountKnown: true, exchangeable: item.exchangeable && BigInt(remainingLimit) > 0n }
        })
        applyCatalog(goods)
        // cmd97 may include the latest coin balance; an absent balance must not reset it to zero.
        if (snapshot.value && data.balance != null) {
          snapshot.value.luckCoin = { ...snapshot.value.luckCoin, itemId: '1033', balance: data.balance, balanceKnown: true }
          const gate = snapshot.value.actions?.exchange
          if (gate) {
            const available = BigInt(data.balance) > 0n && data.goods.some((entry: SweetPotatoCatalogEntry) => entry.exchangeable && BigInt(entry.limit) > 0n)
            Object.assign(gate, { availabilityKnown: true, available, enabled: snapshot.value.active && available,
              reason: available ? '' : '福气币不足或目录为空' })
          }
        }
        return true
      } catch (cause) {
        if (matches(target, requestGeneration) && revision === mutationVersion) {
          catalogError.value = getApiErrorMessage(cause, '读取兑换目录失败')
          catalogStale.value = true
        }
        return false
      } finally {
        if (matches(target, requestGeneration)) catalogLoading.value = false
      }
    })()
    catalogFlight = request
    const result = await request
    if (catalogFlight === request) catalogFlight = null
    return result
  }
  async function loadRecords(): Promise<boolean> {
    const target = accountId.value
    if (!target || !current.value || pending.value || !snapshot.value?.active) return false
    if (recordsFlight) return recordsFlight
    const requestGeneration = generation
    recordsLoading.value = true
    recordsError.value = ''
    const request = (async () => {
      try {
        const response = await api.get(`${ENDPOINT}/records`, options(target))
        if (!matches(target, requestGeneration)) return false
        if (!response.data?.ok) throw new Error(getApiErrorMessage(response.data, '读取收购记录失败'))
        if (!Array.isArray(response.data.data?.records)) throw new Error('收购记录结构无效，请刷新重试')
        records.value = response.data.data.records
        return true
      } catch (cause) {
        if (matches(target, requestGeneration)) recordsError.value = getApiErrorMessage(cause, '读取收购记录失败')
        return false
      } finally {
        if (matches(target, requestGeneration)) recordsLoading.value = false
      }
    })()
    recordsFlight = request
    const result = await request
    if (recordsFlight === request) recordsFlight = null
    return result
  }
  async function loadExtras(kind?: 'catalog' | 'records') {
    if (kind === 'catalog') return loadCatalog()
    if (kind === 'records') return loadRecords()
    const results = await Promise.all([loadCatalog(), loadRecords()])
    return results.every(Boolean)
  }
  async function getShopQuote(shopTarget: string, arkToken?: string) {
    const target = accountId.value
    const requestGeneration = generation
    const raw = String(shopTarget || '').trim()
    const explicitToken = String(arkToken || '').trim()
    const isGidOnly = /^\d+$/.test(raw)
    const isShareToken = /^\d+:\S+$/.test(raw)
    if (!target || !current.value || (!isGidOnly && !isShareToken)) throw new Error('铺子凭据无效，请填写 gid:ark_token')
    const params: Record<string, string> = isShareToken
      ? { shareToken: raw }
      : { shopGid: raw, ...(explicitToken ? { arkToken: explicitToken } : {}) }
    const response = await api.get(`${ENDPOINT}/shop`, { ...options(target), params })
    if (!matches(target, requestGeneration)) throw new Error('账号已切换，请重新查询铺子')
    if (!response.data?.ok) throw new Error(getApiErrorMessage(response.data, '查询他人铺子行情失败'))
    const data = response.data.data || {}
    return { ...data, price: data.price ?? (Number(data.basePrice || 0) + Number(data.bonusPrice || 0)), canSell: data.canSell === true }
  }
  async function operate(action: 'seed/claim' | 'share' | 'sell' | 'exchange' | 'commission/claim', body: Record<string, unknown> = {}) {
    const target = accountId.value
    if (!target || !current.value || pending.value || loading.value || !snapshot.value?.active) return false
    type ActionKey = keyof NonNullable<SweetPotatoSnapshot['actions']>
    const key: Record<typeof action, ActionKey> = {
      'seed/claim': 'claimSeed', share: 'share', sell: 'sell', exchange: 'exchange', 'commission/claim': 'claimCommission',
    }
    const gate = snapshot.value.actions?.[key[action]]
    const shopTarget = String(body.shareToken || body.shopGid || '').trim()
    const sellingToOtherShop = action === 'sell' && (/^\d+$/.test(shopTarget) || /^\d+:\S+$/.test(shopTarget))
    if (!sellingToOtherShop && (!gate?.enabled || !gate.availabilityKnown || !gate.available)) return false
    if (sellingToOtherShop && (!snapshot.value.sweetPotato?.balanceKnown || Number(body.count) > Number(snapshot.value.sweetPotato.balance))) return false
    const exchangeEntry = action === 'exchange' ? catalog.value.find(item => item.index === Number(body.index)) : undefined
    if (action === 'exchange') {
      const remaining = exchangeEntry ? remainingCount(exchangeEntry) : null
      if (catalogStale.value || catalogLoading.value || !exchangeEntry?.exchangeable || remaining === null || BigInt(remaining) < BigInt(String(body.count || '0'))) return false
    }
    const requestGeneration = generation
    mutationVersion++
    // Invalidate cached catalog before any economy-changing write. A failed or uncertain
    // response must leave exchange disabled until a fresh cmd97/full snapshot succeeds.
    catalogStale.value = true
    pending.value = action
    lastResult.value = null
    error.value = ''
    try {
      // Drain outstanding reads before a mutation. Their earlier economic values are invalidated above.
      await Promise.all([catalogFlight, recordsFlight])
      if (!matches(target, requestGeneration)) return false
      const response = await api.post(`${ENDPOINT}/${action}`, body, options(target))
      if (!matches(target, requestGeneration)) return false
      if (!response.data?.ok) throw new Error(getApiErrorMessage(response.data, '活动操作失败'))
      const result = response.data.data
      if (result?.success !== true) throw new Error('服务端未确认操作结果，请刷新核对')
      const resultMessage = String(result?.message || result?.result?.message || '')
      lastResult.value = { action, message: resultMessage || (action === 'share' ? '分享卡片已准备/上报' : '操作已完成'), result: result?.result }
      if (validSnapshot(result.snapshot)) applySnapshot(result.snapshot)
      else {
        catalogStale.value = true
        await refresh(target, true, true)
      }
      if (action === 'exchange') {
        // Explicitly query cmd97 after the successful transaction so the visible
        // remaining quantity is refreshed before releasing the exchange lock.
        catalogStale.value = true
        const catalogSynced = await loadCatalog(true, true)
        if (!catalogSynced) error.value = '兑换已完成，但剩余商品数量刷新失败；请刷新兑换目录后再兑换。'
      }
      if (result?.refreshError) error.value = `操作已完成；状态刷新失败：${result.refreshError}`
      return true
    } catch (cause) {
      if (matches(target, requestGeneration)) {
        catalogStale.value = true
        error.value = `${getApiErrorMessage(cause, '活动操作失败')}。请刷新确认最新状态。`
      }
      return false
    } finally {
      if (matches(target, requestGeneration)) pending.value = ''
    }
  }
  return { snapshot, accountId, current, loading, loaded, error, pending, lastResult, catalog, records,
    catalogLoading, recordsLoading, catalogError, recordsError, catalogUpdatedAt, catalogStale, extrasError, loadingExtras,
    selectAccount, clear, refresh, loadCatalog, loadExtras, loadRecords, getShopQuote, operate }
})
