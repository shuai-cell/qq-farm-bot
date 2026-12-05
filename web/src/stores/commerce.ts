import { defineStore } from 'pinia'
import { ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'

export interface CommerceItemDto {
  id: number
  count: number
  name: string
  image: string
  rarity: number
}

export interface PurchaseLimitDto {
  type: number
  bought: number
  max: number
  remaining: number | null
}

export interface MallGoodsDto {
  id: number
  name: string
  type: number
  rewards: CommerceItemDto[]
  price: CommerceItemDto & { balance: number | null }
  originalPrice?: number | null
  isFree: boolean
  limit: PurchaseLimitDto | null
  isLimited: boolean
  discountText: string
  isDiscounted: boolean
  discountEndTime: number
  available: boolean
  purchasable: boolean
  purchaseStatus?: 'available' | 'sold_out' | 'owned' | 'ad_required' | 'share_required' | 'svip_required' | 'unavailable'
  unavailableReason?: string
}

export interface MallCatalogDto {
  shopId?: number
  version?: number
  membership?: { isSvip: boolean, remainingDays: number } | null
  slotType: number
  subSlotType: number
  serverTime: number
  refreshCountdown: number
  currencies: Array<CommerceItemDto & { balanceKnown: boolean }>
  goods: MallGoodsDto[]
}

export interface MysteryShopDto {
  active: boolean
  serverTime: number
  activeTime?: number
  expireTime?: number
  npc: null | {
    id: number
    reward: CommerceItemDto
    price: CommerceItemDto & { balance: number | null }
    originalPrice: number
    unitPrice: number
    unitOriginalPrice: number
    discountPercent: number
  }
}

export const useCommerceStore = defineStore('commerce', () => {
  const mall = ref<MallCatalogDto | null>(null)
  const mystery = ref<MysteryShopDto | null>(null)
  const mallLoading = ref(false)
  const mysteryLoading = ref(false)
  const mysteryPurchasing = ref(false)
  const purchasingGoodsId = ref<number | null>(null)
  const error = ref('')
  const notice = ref('')
  let requestVersion = 0
  let mallAccountId = ''
  let mallRequestKey = ''
  let mallPurchaseInFlight = false
  let mysteryAccountId = ''

  function isCurrent(version: number, accountId: string) {
    return version === requestVersion && String(localStorage.getItem('current_account_id') || '') === accountId
  }

  function clearMessages() {
    error.value = ''
    notice.value = ''
  }

  // A hidden/unmounted catalog must not receive a late read or purchase response.
  function invalidateMallRequests() {
    if (!mallRequestKey)
      return
    requestVersion++
    mallRequestKey = ''
    mallLoading.value = false
  }

  function reset() {
    requestVersion++
    mallRequestKey = ''
    mall.value = null
    mystery.value = null
    mallAccountId = ''
    mysteryAccountId = ''
    mallLoading.value = false
    mysteryLoading.value = false
    if (!mallPurchaseInFlight)
      purchasingGoodsId.value = null
    mysteryPurchasing.value = false
    clearMessages()
  }

  async function mergeDiamondBalance(accountId: string, catalog: MallCatalogDto) {
    const diamond = catalog.currencies.find(currency => currency.id === 1004)
    if (!diamond)
      return

    try {
      const response = await api.get('/api/diamond', {
        headers: { 'x-account-id': accountId },
        skipErrorToast: true,
      } as any)
      if (!response.data?.ok)
        return
      const balance = Number(response.data.data?.diamond)
      if (!Number.isFinite(balance) || balance < 0)
        return

      catalog.currencies = catalog.currencies.map(currency => currency.id === 1004
        ? { ...currency, count: balance, balanceKnown: true }
        : currency)
      catalog.goods = catalog.goods.map(goods => goods.price.id === 1004
        ? { ...goods, price: { ...goods.price, balance } }
        : goods)
    }
    catch {
      // Keep the catalog usable if the optional balance refresh is unavailable.
    }
  }

  async function fetchMall(accountId: string, slotType = 1, propsShop = false, rareShop = false) {
    const id = String(accountId || '').trim()
    if (!id) {
      reset()
      return
    }
    const shopKey = rareShop ? 'rare' : propsShop ? 'props' : `mall:${slotType}`
    const key = `${id}:${shopKey}`
    // Duplicate/background reads must not race with a current read or purchase.
    if (mallRequestKey === key && (mallLoading.value || mallPurchaseInFlight))
      return
    const version = ++requestVersion
    if (mallAccountId !== id || mallRequestKey !== key)
      mall.value = null
    mallAccountId = id
    mallRequestKey = key
    mallLoading.value = true
    mysteryLoading.value = false
    clearMessages()
    try {
      const response = await api.get(rareShop ? '/api/rare-shop' : propsShop ? '/api/props-shop' : '/api/game-mall', {
        headers: { 'x-account-id': id },
        params: rareShop || propsShop ? undefined : { slotType, subSlotType: 1 },
        skipErrorToast: true,
      } as any)
      if (!isCurrent(version, id))
        return
      if (!response.data?.ok)
        throw new Error(getApiErrorMessage(response.data, rareShop ? '稀有商店读取失败' : '商城加载失败'))
      const catalog = response.data.data as MallCatalogDto
      await mergeDiamondBalance(id, catalog)
      if (!isCurrent(version, id))
        return
      mall.value = catalog
    }
    catch (cause: any) {
      if (!isCurrent(version, id))
        return
      error.value = getApiErrorMessage(cause, rareShop ? '稀有商店读取失败' : '商城加载失败')
    }
    finally {
      if (isCurrent(version, id))
        mallLoading.value = false
    }
  }

  async function purchaseMall(accountId: string, goods: MallGoodsDto, count: number) {
    const id = String(accountId || '').trim()
    if (!id || !isCurrent(requestVersion, id) || mallAccountId !== id || !mallRequestKey || !mall.value
      || mallLoading.value || mallPurchaseInFlight || mysteryPurchasing.value || !Number.isSafeInteger(count) || count < 1
      || !mall.value.goods.some(item => item.id === goods.id)) {
      return false
    }
    const slotType = mall.value.slotType
    const propsShop = mall.value.shopId === 4
    const rareShop = mall.value.shopId === 8
    const expectedOffer = { price: { id: goods.price.id, count: goods.price.count }, rewards: goods.rewards.map(item => ({ id: item.id, count: item.count })) }
    const version = requestVersion
    mallPurchaseInFlight = true
    purchasingGoodsId.value = goods.id
    clearMessages()
    try {
      const response = await api.post(rareShop ? '/api/rare-shop/purchase' : propsShop ? '/api/props-shop/purchase' : '/api/game-mall/purchase', {
        goodsId: goods.id,
        count,
        ...(rareShop
          ? { expectedOffer: { ...expectedOffer, version: mall.value.version } }
          : {
              expectedPrice: { ...expectedOffer.price, rewards: expectedOffer.rewards },
              ...(propsShop ? { expectedOffer } : {}),
              slotType,
            }),
      }, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent(version, id))
        return false
      if (!response.data?.ok)
        throw new Error(getApiErrorMessage(response.data, '购买失败'))
      const catalog = response.data.data.catalog as MallCatalogDto | null
      if (catalog)
        await mergeDiamondBalance(id, catalog)
      if (!isCurrent(version, id))
        return false
      const refreshRequired = response.data.data.refreshRequired || !catalog
      mall.value = refreshRequired ? null : catalog
      const rewards = (response.data.data.purchase?.rewards || [])
        .map((item: CommerceItemDto) => `${item.name} x${item.count}`)
        .join('、')
      notice.value = (rewards ? `购买成功：${rewards}` : '购买成功') + (refreshRequired ? '；请重新读取商城确认最新状态' : '')
      return true
    }
    catch (cause: any) {
      if (isCurrent(version, id)) {
        // A failed receipt or timed-out write may already have changed stock.
        if (rareShop)
          mall.value = null
        error.value = getApiErrorMessage(cause, '购买失败')
      }
      return false
    }
    finally {
      mallPurchaseInFlight = false
      purchasingGoodsId.value = null
    }
  }

  async function fetchMystery(accountId: string) {
    const id = String(accountId || '').trim()
    if (!id) {
      reset()
      return
    }
    const version = ++requestVersion
    if (mysteryAccountId !== id)
      mystery.value = null
    mysteryAccountId = id
    mallRequestKey = ''
    mysteryLoading.value = true
    mallLoading.value = false
    clearMessages()
    try {
      const response = await api.get('/api/mystery-shop', {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent(version, id))
        return
      if (!response.data?.ok)
        throw new Error(getApiErrorMessage(response.data, '神秘商人加载失败'))
      mystery.value = response.data.data
    }
    catch (cause: any) {
      if (!isCurrent(version, id))
        return
      error.value = getApiErrorMessage(cause, '神秘商人加载失败')
    }
    finally {
      if (isCurrent(version, id))
        mysteryLoading.value = false
    }
  }

  async function purchaseMystery(accountId: string, npcId: number) {
    const id = String(accountId || '').trim()
    if (!id || mysteryPurchasing.value)
      return false
    mysteryPurchasing.value = true
    clearMessages()
    try {
      const response = await api.post('/api/mystery-shop/purchase', { npcId }, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!response.data?.ok)
        throw new Error(getApiErrorMessage(response.data, '购买失败'))
      if (String(localStorage.getItem('current_account_id') || '') !== id)
        return false
      mystery.value = response.data.data.shop
      const purchase = response.data.data.purchase as { reward?: CommerceItemDto, price?: CommerceItemDto } | undefined
      const reward = purchase?.reward
      const price = purchase?.price
      if (reward && price)
        notice.value = `购买成功：获得 ${reward.name} x${reward.count}，花费 ${price.count.toLocaleString()} ${price.name}`
      else if (reward)
        notice.value = `购买成功：获得 ${reward.name} x${reward.count}`
      else
        notice.value = '购买成功'
      return true
    }
    catch (cause: any) {
      if (String(localStorage.getItem('current_account_id') || '') === id)
        error.value = getApiErrorMessage(cause, '购买失败')
      return false
    }
    finally {
      mysteryPurchasing.value = false
    }
  }

  return {
    mall,
    mystery,
    mallLoading,
    mysteryLoading,
    mysteryPurchasing,
    purchasingGoodsId,
    error,
    notice,
    reset,
    clearMessages,
    invalidateMallRequests,
    fetchMall,
    purchaseMall,
    fetchMystery,
    purchaseMystery,
  }
})
