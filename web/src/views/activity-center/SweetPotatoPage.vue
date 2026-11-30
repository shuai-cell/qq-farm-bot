<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { NInputNumber } from 'naive-ui/es/input-number'
import { NModal } from 'naive-ui/es/modal'
import { NSlider } from 'naive-ui/es/slider'
import { NTab, NTabs } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import ActivityRulesDialog from '@/components/activity/ActivityRulesDialog.vue'
import type { SweetPotatoCatalogEntry } from '@/stores/sweet-potato'
import { useAccountStore } from '@/stores/account'
import { useSweetPotatoStore } from '@/stores/sweet-potato'

const emit = defineEmits<{ back: [] }>()
const accountStore = useAccountStore()
const store = useSweetPotatoStore()
const { currentAccountId } = storeToRefs(accountStore)
const { snapshot, loading, error, pending, lastResult, records, catalog, catalogLoading, catalogError, catalogUpdatedAt, catalogStale, recordsLoading, recordsError } = storeToRefs(store)

const tab = ref<'shop' | 'exchange'>('shop')
const rulesOpen = ref(false)
const recordsOpen = ref(false)
const exchangeItem = ref<number | null>(null)
const exchangeCount = ref(1)
const sellCount = ref('')

// 凭据查铺（预留入口：粘贴 gid:ark_token 查询他人铺子报价并出售）
const shareTokenInput = ref('')
const shareQuote = ref<any>(null)
const shareQuoteToken = ref('')
const shareQuoteLoading = ref(false)
const shareQuoteError = ref('')
const shareSellCount = ref('')

interface RuleSection {
  key: string
  badge: string
  title: string
  icon: string
  items: string[]
}

const ruleSections: RuleSection[] = [
  {
    key: 'time',
    badge: '活动时间',
    title: '限时开启，到期自动结算',
    icon: 'i-carbon-calendar',
    items: ['2026年11月25日 — 2026年12月9日'],
  },
  {
    key: 'intro',
    badge: '活动简介',
    title: '种红薯 · 收蜜薯 · 换福气好礼',
    icon: 'i-carbon-sprout',
    items: [
      '活动期间进入「以薯换福」，领取并种植红薯种子，收获红薯时可额外获得活动蜜薯。',
      '将蜜薯出售给小铺赚取福气币，可前往兑换商店换取盆栽·七色花弦、福气金豆礼包与实用道具。',
    ],
  },
  {
    key: 'daily',
    badge: '每日玩法',
    title: '领种、种植与小铺收购',
    icon: 'i-carbon-store',
    items: [
      '当日首次进入活动弹出「今日售价」，可免费领取当日红薯种子。',
      '红薯种子种入普通农田，成熟后收获红薯，并额外收获蜜薯。',
      '蜜薯可按本人铺子当日收购价不限量出售；也可通过他人分享卡片中的凭据（gid:ark_token）查询对方铺子行情并售卖，出售占用对方每日接收额度，铺主同时获得福气币分红。',
    ],
  },
  {
    key: 'share',
    badge: '分享暴击',
    title: '每日首次分享触发加价',
    icon: 'i-carbon-share',
    items: [
      '每日首次成功将自己的铺子分享给 QQ/微信好友或群聊，可触发一次分享暴击涨价。',
      '暴击加价每日 0 点清零，次日可重新触发。',
    ],
  },
  {
    key: 'settle',
    badge: '自动结算',
    title: '每日 24:00 兜底清仓',
    icon: 'i-carbon-time',
    items: [
      '每日 24:00，系统自动按本人铺子当日最终收购价售出持有的全部蜜薯，福气币自动入账，蜜薯清零。',
    ],
  },
]

// Advance the last server timestamp locally; a stale snapshot must not keep actions alive.
const clock = ref(Date.now())
const serverOffset = ref(0)
const inventoryUpdatedAt = ref(0)
const visible = ref(typeof document !== 'undefined' && document.visibilityState === 'visible')
let disposed = false
let accountGeneration = 0
let quoteSequence = 0
let exchangeSequence = 0
const openingExchange = ref(false)
const serverNow = computed(() => (clock.value + serverOffset.value) / 1000)
const activityState = computed(() => {
  const s = snapshot.value
  if (!s || !Number.isFinite(s.startTime) || !Number.isFinite(s.endTime) || s.startTime <= 0 || s.endTime <= s.startTime)
    return 'unknown'
  if (serverNow.value < s.startTime) return 'upcoming'
  if (serverNow.value >= s.endTime) return 'ended'
  return 'active'
})
const pageActive = computed(() => activityState.value === 'active')
const daysRemaining = computed(() => {
  if (!snapshot.value) return null
  const day = (seconds: number) => Math.floor((seconds + 8 * 3600) / 86400)
  return Math.max(0, day(snapshot.value.endTime) - day(serverNow.value))
})
const period = computed(() => {
  if (!snapshot.value) return ''
  const format = (sec: number) => new Date(sec * 1000).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Shanghai' })
  return `${format(snapshot.value.startTime)} — ${format(snapshot.value.endTime)}`
})
const periodBadge = computed(() => activityState.value === 'upcoming' ? '未开始' : activityState.value === 'ended' ? '已结束' : activityState.value === 'unknown' ? '时间待确认' : daysRemaining.value === 0 ? '今日结束' : `还剩 ${daysRemaining.value} 天`)
function updatedTime(value: number) {
  return value > 0 ? new Date(value).toLocaleTimeString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' }) : '尚未同步'
}
function currentRequest(id: string, version: number) {
  return !disposed && version === accountGeneration && id === String(currentAccountId.value || '')
}
watch(snapshot, (value, previous) => {
  if (!value) return
  clock.value = Date.now()
  // Catalog-only balance updates can retain serverTime: don't reset elapsed time.
  if (!previous || previous.serverTime !== value.serverTime)
    serverOffset.value = value.serverTime * 1000 - clock.value
  inventoryUpdatedAt.value = clock.value
}, { immediate: true, flush: 'sync' })

const ownQuote = computed(() => snapshot.value?.queryState)
const honeyBalance = computed(() => {
  const value = snapshot.value?.sweetPotato?.balance
  return snapshot.value?.sweetPotato?.balanceKnown && /^\d+$/.test(String(value ?? '')) ? Number(value) : 0
})
const luckCoinBalance = computed(() => {
  const value = snapshot.value?.luckCoin?.balance
  return snapshot.value?.luckCoin?.balanceKnown && /^\d+$/.test(String(value ?? '')) ? Number(value) : 0
})

const ownSellPreview = computed(() => {
  const count = Number(sellCount.value)
  const price = Number(ownQuote.value?.price || 0)
  if (!Number.isSafeInteger(count) || count < 1 || price <= 0)
    return null
  return String(count * price)
})

const shareSellMax = computed(() => {
  if (!shareQuote.value)
    return 0
  const remaining = /^\d+$/.test(String(shareQuote.value.remaining ?? '')) ? Number(shareQuote.value.remaining) : 0
  return Math.max(0, Math.min(honeyBalance.value, remaining))
})

const shareSellPreview = computed(() => {
  const count = Number(shareSellCount.value)
  const price = Number(shareQuote.value?.price || 0)
  if (!Number.isSafeInteger(count) || count < 1 || price <= 0)
    return null
  return String(count * price)
})

const shareTokenValid = computed(() => /^\d+:\S+$/.test(shareTokenInput.value.trim()))

const exchangeTarget = computed(() => exchangeItem.value === null ? null : catalog.value.find(item => item.index === exchangeItem.value) || null)
function inventoryRemaining(item: SweetPotatoCatalogEntry) {
  const value = item.remainingCountKnown ? item.remainingCount : item.remainingCount ?? item.limit
  return /^\d+$/.test(String(value ?? '')) ? String(value) : null
}
const exchangeMax = computed(() => {
  const item = exchangeTarget.value
  const balance = snapshot.value?.luckCoin?.balance
  const remaining = item ? inventoryRemaining(item) : null
  if (!item || remaining === null || !snapshot.value?.luckCoin?.balanceKnown || !Number.isSafeInteger(Number(remaining)) || !/^\d+$/.test(item.price) || !/^\d+$/.test(String(balance ?? '')) || Number(item.price) <= 0)
    return 0
  return Math.max(0, Math.min(Number(remaining), Math.floor(Number(balance) / Number(item.price))))
})

const actionBusy = computed(() => !!pending.value || loading.value || !pageActive.value)
const ownSellEnabled = computed(() => !!snapshot.value?.actions?.sell?.enabled && !actionBusy.value)
const exchangeableCount = computed(() => catalog.value.filter(item => itemAffordable(item)).length)
const exchangeBlocked = computed(() => actionBusy.value || catalogLoading.value || catalogStale.value || !!catalogError.value || !exchangeTarget.value?.exchangeable || exchangeMax.value < 1)
watch(exchangeMax, max => { exchangeCount.value = max > 0 ? Math.max(1, Math.min(exchangeCount.value, max)) : 1 })
function setExchangeCount(value: number | null) {
  exchangeCount.value = Math.max(1, Math.min(Math.max(1, exchangeMax.value), Math.floor(value || 1)))
}

function amount(value?: string | number | null) {
  if (value === null || value === undefined || value === '')
    return '—'
  const num = Number(value)
  return Number.isFinite(num) ? num.toLocaleString('zh-CN') : String(value)
}

function itemAffordable(item: SweetPotatoCatalogEntry) {
  const remaining = inventoryRemaining(item)
  return pageActive.value && !catalogStale.value && !catalogError.value && !catalogLoading.value
    && item.exchangeable && remaining !== null && Number(remaining) > 0
    && !!snapshot.value?.luckCoin?.balanceKnown
    && luckCoinBalance.value >= Number(item.price)
}

function itemMaxCount(item: SweetPotatoCatalogEntry) {
  const remaining = inventoryRemaining(item)
  if (!snapshot.value?.luckCoin?.balanceKnown || remaining === null || !/^\d+$/.test(item.price) || !Number.isSafeInteger(Number(remaining)) || Number(item.price) <= 0)
    return 0
  return Math.max(0, Math.min(Number(remaining), Math.floor(luckCoinBalance.value / Number(item.price))))
}

function fillOwnSellAll() {
  if (honeyBalance.value > 0)
    sellCount.value = String(honeyBalance.value)
}

function fillShareSellAll() {
  if (shareSellMax.value > 0)
    shareSellCount.value = String(shareSellMax.value)
}

async function refresh(force = true) {
  const id = String(currentAccountId.value || '')
  if (!id) {
    store.clear()
    return
  }
  await store.refresh(id, force)
  // Snapshot already contains the catalog and inventory; no extra catalog RPC here.
}

async function queryShareShop() {
  const token = shareTokenInput.value.trim()
  const id = String(currentAccountId.value || '')
  const version = accountGeneration
  if (!id || !pageActive.value || !token || shareQuoteLoading.value)
    return
  const sequence = ++quoteSequence
  shareQuoteLoading.value = true
  shareQuoteError.value = ''
  try {
    const quote = await store.getShopQuote(token)
    if (!currentRequest(id, version) || sequence !== quoteSequence || token !== shareTokenInput.value.trim()) return
    shareQuote.value = quote
    shareQuoteToken.value = token
    shareSellCount.value = ''
  }
  catch (cause: any) {
    if (!currentRequest(id, version) || sequence !== quoteSequence) return
    shareQuote.value = null
    shareQuoteToken.value = ''
    shareQuoteError.value = cause?.message || '铺子凭据查询失败，请确认格式为 gid:ark_token'
  }
  finally {
    if (currentRequest(id, version) && sequence === quoteSequence) shareQuoteLoading.value = false
  }
}

function clearShareQuote() {
  quoteSequence++
  shareQuoteLoading.value = false
  shareTokenInput.value = ''
  shareQuote.value = null
  shareQuoteToken.value = ''
  shareQuoteError.value = ''
  shareSellCount.value = ''
}

async function sellOwn() {
  const id = String(currentAccountId.value || '')
  const version = accountGeneration
  if (actionBusy.value) return
  const count = Number(sellCount.value)
  if (!Number.isSafeInteger(count) || count < 1)
    return
  if (await store.operate('sell', { count }) && currentRequest(id, version))
    sellCount.value = ''
}

async function sellToShareShop() {
  const id = String(currentAccountId.value || '')
  const version = accountGeneration
  const token = shareQuoteToken.value
  if (actionBusy.value) return
  const count = Number(shareSellCount.value)
  if (!shareQuoteToken.value || !Number.isSafeInteger(count) || count < 1)
    return
  if (await store.operate('sell', { shareToken: token, count }) && currentRequest(id, version) && token === shareQuoteToken.value) {
    shareSellCount.value = ''
    await queryShareShop()
  }
}

async function openRecords() {
  recordsOpen.value = true
  await store.loadRecords()
}

async function openExchange(index: number) {
  const id = String(currentAccountId.value || '')
  const version = accountGeneration
  if (!id || actionBusy.value || openingExchange.value) return
  const sequence = ++exchangeSequence
  openingExchange.value = true
  try {
    await store.loadCatalog()
    if (!currentRequest(id, version) || sequence !== exchangeSequence || catalogStale.value || catalogError.value) return
    const item = catalog.value.find(entry => entry.index === index)
    if (!item || !itemAffordable(item) || itemMaxCount(item) < 1) return
    exchangeItem.value = index
    exchangeCount.value = 1
  }
  finally {
    if (currentRequest(id, version) && sequence === exchangeSequence) openingExchange.value = false
  }
}

async function confirmExchange() {
  const id = String(currentAccountId.value || '')
  const version = accountGeneration
  clock.value = Date.now()
  if (exchangeBlocked.value || !Number.isSafeInteger(exchangeCount.value)) return
  if (exchangeTarget.value && exchangeCount.value > 0 && exchangeCount.value <= exchangeMax.value) {
    if (await store.operate('exchange', { index: exchangeTarget.value.index, count: exchangeCount.value }) && currentRequest(id, version))
      exchangeItem.value = null
  }
}

async function doAction(action: 'seed/claim' | 'share' | 'commission/claim') {
  if (!actionBusy.value) await store.operate(action)
}

watch(currentAccountId, async (id) => {
  accountGeneration++
  exchangeSequence++
  exchangeItem.value = null
  exchangeCount.value = 1
  openingExchange.value = false
  recordsOpen.value = false
  rulesOpen.value = false
  sellCount.value = ''
  inventoryUpdatedAt.value = 0
  clearShareQuote()
  const version = accountGeneration
  if (!id) { store.clear(); return }
  await store.refresh(String(id), true)
  if (!currentRequest(String(id), version)) return
  if (tab.value === 'exchange' && pageActive.value) void store.loadCatalog()
}, { immediate: true, flush: 'sync' })
watch(tab, value => {
  if (value === 'exchange' && currentAccountId.value && pageActive.value) void store.loadCatalog()
})

let syncTimer: ReturnType<typeof setInterval> | undefined
let clockTimer: ReturnType<typeof setInterval> | undefined
function stopTimers() {
  if (syncTimer) clearInterval(syncTimer)
  if (clockTimer) clearInterval(clockTimer)
  syncTimer = undefined
  clockTimer = undefined
}
function scheduleTimers() {
  stopTimers()
  if (disposed || !visible.value || activityState.value === 'ended' || !currentAccountId.value) return
  clockTimer = setInterval(() => { clock.value = Date.now() }, 1000)
  if (!pageActive.value) return
  syncTimer = setInterval(() => {
    clock.value = Date.now()
    if (visible.value && pageActive.value) void refresh(true)
  }, 60_000)
}
function syncVisible() {
  visible.value = document.visibilityState === 'visible'
  clock.value = Date.now()
  scheduleTimers()
  if (visible.value && currentAccountId.value && activityState.value !== 'ended') void refresh(true)
}
watch([pageActive, visible, currentAccountId], scheduleTimers)
onMounted(() => {
  document.addEventListener('visibilitychange', syncVisible)
  scheduleTimers()
})
onUnmounted(() => {
  disposed = true
  accountGeneration++
  quoteSequence++
  exchangeSequence++
  stopTimers()
  document.removeEventListener('visibilitychange', syncVisible)
})
</script>

<template>
  <section class="sweet-page">
    <header class="sweet-head">
      <div class="sweet-head__lead">
        <NButton quaternary circle aria-label="返回活动列表" @click="emit('back')">
          <span class="i-carbon-arrow-left" />
        </NButton>
        <img class="sweet-head__icon" src="/activity-assets/sweet-potato/icon.png" alt="" width="36" height="44">
        <div class="sweet-head__text">
          <h1>以薯换福</h1>
          <p>
            <span class="i-carbon-calendar" aria-hidden="true" />
            <span>{{ period || '活动时间读取中' }}</span>
            <span
              v-if="daysRemaining !== null"
              class="sweet-head__badge"
              :class="{ 'is-urgent': pageActive && daysRemaining <= 1, 'is-ended': !pageActive }"
            >
              {{ periodBadge }}
            </span>
          </p>
        </div>
      </div>
      <div class="sweet-head__actions">
        <NButton quaternary @click="rulesOpen = true">
          <template #icon>
            <span class="i-carbon-information" />
          </template>
          <span class="sweet-head__rules-label">活动说明</span>
        </NButton>
        <NButton quaternary circle :loading="loading" aria-label="刷新活动" @click="refresh(true)">
          <span class="i-carbon-renew" />
        </NButton>
      </div>
    </header>

    <NTabs v-model:value="tab" type="line" animated class="sweet-tabs">
      <NTab name="shop">
        <span class="sweet-tab">
          <span class="i-carbon-store" />
          <span>红薯小铺</span>
        </span>
      </NTab>
      <NTab name="exchange">
        <span class="sweet-tab">
          <span class="i-carbon-catalog" />
          <span>兑换商店</span>
          <i v-if="exchangeableCount > 0" class="sweet-tab__dot" aria-hidden="true" />
        </span>
      </NTab>
    </NTabs>

    <main class="sweet-body">
      <div v-if="!currentAccountId" class="sweet-state">
        <span class="sweet-state__icon i-carbon-user-avatar" />
        <strong>尚未选择账号</strong>
        <p>请先在左侧选择一个运行中的账号，再查看以薯换福活动状态。</p>
      </div>
      <div v-else-if="loading && !snapshot" class="sweet-state">
        <span class="sweet-state__icon i-svg-spinners-ring-resize" />
        <strong>正在读取活动数据…</strong>
      </div>
      <div v-else-if="error && !snapshot" class="sweet-state is-error">
        <span class="sweet-state__icon i-carbon-warning-alt" />
        <strong>读取活动失败</strong>
        <p>{{ error }}</p>
        <NButton size="small" type="primary" secondary @click="refresh(true)">
          重新加载
        </NButton>
      </div>

      <template v-else-if="snapshot">
        <p class="sweet-sync-status" role="status">库存更新时间：{{ updatedTime(inventoryUpdatedAt) }}（北京时间）。{{ pageActive ? '页面可见时每 60 秒自动刷新，恢复可见时立即查询。' : '活动未开始或已结束，自动刷新已停止。' }} 刷新仅查询服务器库存。</p>
        <div v-if="error" class="sweet-banner is-error">
          <span class="i-carbon-warning-alt" />
          <span>{{ error }}</span>
        </div>
        <div v-if="lastResult?.message" class="sweet-banner is-success">
          <span class="i-carbon-checkmark-filled" />
          <span>{{ lastResult.message }}</span>
        </div>
        <div v-if="!pageActive" class="sweet-banner is-warn">
          <span class="i-carbon-time" />
          <span>活动尚未开始或已经结束，当前仅可查看数据。</span>
        </div>

        <template v-if="tab === 'shop'">
          <!-- 首屏双栏：左今日行情主卡 + 右核心库存与提成网格 -->
          <section class="shop-hero">
            <article class="sweet-card hero-quote">
              <div class="hero-quote__head">
                <span class="hero-quote__kicker">
                  <span class="i-carbon-chart-line" />
                  本人小铺今日收购价
                </span>
                <span class="hero-quote__status" :class="{ 'is-open': ownQuote?.canSell === true }">
                  {{ ownQuote?.canSell === true ? '收薯中 · 不限量' : ownQuote?.canSell === false ? '暂停收购' : '状态读取中' }}
                </span>
              </div>

              <div class="hero-quote__value">
                <strong>{{ amount(ownQuote?.price) }}</strong>
                <span>福气币 / 蜜薯</span>
              </div>

              <div class="hero-quote__breakdown">
                <div class="breakdown-chip">
                  <small>基础收购价</small>
                  <b>{{ amount(ownQuote?.basePrice) }}</b>
                </div>
                <span class="breakdown-plus" aria-hidden="true">+</span>
                <div class="breakdown-chip" :class="{ 'is-boosted': Number(ownQuote?.bonusPrice || 0) > 0 }">
                  <small>分享暴击加成</small>
                  <b>+{{ amount(ownQuote?.bonusPrice) }}</b>
                </div>
                <div class="breakdown-chip is-quota">
                  <small>好友来卖剩余额度</small>
                  <b>{{ amount(ownQuote?.remaining) }}</b>
                </div>
              </div>
            </article>

            <div class="hero-metrics">
              <article class="sweet-card metric-card">
                <div class="metric-card__top">
                  <img class="metric-card__img" src="/activity-assets/sweet-potato/seed.svg" alt="">
                  <small>红薯种子</small>
                </div>
                <strong>{{ snapshot.seed?.balanceKnown ? amount(snapshot.seed.balance) : '未知' }}</strong>
                <span class="metric-card__sub">{{ snapshot.daily?.seedClaimed ? '今日免费种子已领' : '今日可领免费种子' }}</span>
              </article>

              <article class="sweet-card metric-card is-honey">
                <div class="metric-card__top">
                  <img class="metric-card__img" src="/activity-assets/sweet-potato/honey.svg" alt="">
                  <small>持有蜜薯</small>
                </div>
                <strong>{{ snapshot.sweetPotato?.balanceKnown ? amount(snapshot.sweetPotato.balance) : '未知' }}</strong>
                <span class="metric-card__sub">24:00 自动按本人价结算</span>
              </article>

              <article class="sweet-card metric-card is-coin">
                <div class="metric-card__top">
                  <span class="metric-card__icon is-coin"><span class="i-carbon-currency" /></span>
                  <small>福气币余额</small>
                </div>
                <strong>{{ snapshot.luckCoin?.balanceKnown ? amount(snapshot.luckCoin.balance) : '未知' }}</strong>
                <span class="metric-card__sub">可用于兑换商店好礼</span>
              </article>

              <article class="sweet-card metric-card is-commission">
                <div class="metric-card__top">
                  <span class="metric-card__icon is-commission"><span class="i-carbon-gift" /></span>
                  <small>待领取提成</small>
                </div>
                <div class="metric-card__row">
                  <strong>{{ amount(snapshot.commission?.pending) }}</strong>
                  <NButton
                    size="tiny"
                    type="primary"
                    :disabled="!snapshot.actions?.claimCommission?.enabled || actionBusy"
                    :loading="pending === 'commission/claim'"
                    @click="doAction('commission/claim')"
                  >
                    领取
                  </NButton>
                </div>
                <span class="metric-card__sub">好友卖入本人铺子所得分红</span>
              </article>
            </div>
          </section>

          <!-- 日常动作 + 本人小铺出售并排双栏 -->
          <section class="shop-actions-grid">
            <article class="sweet-card action-panel">
              <header class="panel-head">
                <div>
                  <h2>每日任务与暴击</h2>
                  <p>每日 00:01–00:05 自动尝试领种，也可手动触发</p>
                </div>
              </header>
              <div class="daily-items">
                <div class="daily-item">
                  <div class="daily-item__info">
                    <span class="daily-item__badge" :class="{ 'is-done': snapshot.daily?.seedClaimed }">
                      <span :class="snapshot.daily?.seedClaimed ? 'i-carbon-checkmark' : 'i-carbon-sprout'" />
                    </span>
                    <div>
                      <strong>每日红薯种子</strong>
                      <span>{{ snapshot.daily?.seedClaimed ? '今日已领取' : '领取后可种入普通农田收获蜜薯' }}</span>
                    </div>
                  </div>
                  <NButton
                    size="small"
                    type="primary"
                    :disabled="snapshot.daily?.seedClaimed || !pageActive || actionBusy || !snapshot.actions?.claimSeed?.enabled"
                    :loading="pending === 'seed/claim'"
                    @click="doAction('seed/claim')"
                  >
                    {{ snapshot.daily?.seedClaimed ? '已领取' : '立即领取' }}
                  </NButton>
                </div>

                <div class="daily-item">
                  <div class="daily-item__info">
                    <span class="daily-item__badge is-warm" :class="{ 'is-done': snapshot.daily?.shared }">
                      <span :class="snapshot.daily?.shared ? 'i-carbon-checkmark' : 'i-carbon-share'" />
                    </span>
                    <div>
                      <strong>每日分享暴击</strong>
                      <span>{{ snapshot.daily?.shared ? '今日暴击已触发' : '准备分享卡片并上报，触发当日加价' }}</span>
                    </div>
                  </div>
                  <NButton
                    size="small"
                    secondary
                    type="warning"
                    :disabled="snapshot.daily?.shared || !pageActive || actionBusy || !snapshot.actions?.share?.enabled"
                    :loading="pending === 'share'"
                    @click="doAction('share')"
                  >
                    {{ snapshot.daily?.shared ? '今日已分享' : '分享暴击' }}
                  </NButton>
                </div>
              </div>
            </article>

            <article class="sweet-card action-panel">
              <header class="panel-head">
                <div>
                  <h2>出售给本人小铺</h2>
                  <p>按本人当日收购价出售，不限量 · 成交实时到账</p>
                </div>
                <NButton size="small" quaternary :disabled="recordsLoading" @click="openRecords">
                  <template #icon>
                    <span class="i-carbon-receipt" />
                  </template>
                  收购记录
                </NButton>
              </header>

              <div class="sell-box">
                <div class="sell-input-wrap">
                  <input
                    v-model="sellCount"
                    type="number"
                    min="1"
                    :max="honeyBalance || undefined"
                    placeholder="输入出售蜜薯数量"
                  >
                  <button
                    type="button"
                    class="sell-max-btn"
                    :disabled="honeyBalance <= 0 || actionBusy"
                    @click="fillOwnSellAll"
                  >
                    全部 ({{ amount(honeyBalance) }})
                  </button>
                </div>
                <NButton
                  type="primary"
                  :disabled="!ownSellEnabled || !sellCount || Number(sellCount) < 1 || Number(sellCount) > honeyBalance"
                  :loading="pending === 'sell'"
                  @click="sellOwn"
                >
                  出售蜜薯
                </NButton>
              </div>

              <div class="sell-foot">
                <span v-if="ownSellPreview">
                  预计到账 <b>{{ amount(ownSellPreview) }}</b> 福气币（单价 {{ amount(ownQuote?.price) }}）
                </span>
                <span v-else>
                  当前持有蜜薯 <b>{{ snapshot.sweetPotato?.balanceKnown ? amount(snapshot.sweetPotato.balance) : '未知' }}</b> 个
                </span>
              </div>
            </article>
          </section>

          <!-- 预留凭据查铺入口（替换已失效的好友列表直查比价） -->
          <section class="sweet-card token-panel">
            <header class="panel-head">
              <div>
                <div class="panel-title-row">
                  <h2>凭据查铺与出售</h2>
                  <span class="panel-tag">接口预留</span>
                </div>
                <p>因官方接口调整，已无法直接按好友 GID 批量比价；粘贴分享卡片凭据（格式 <code>gid:ark_token</code>）可查询对方实时报价与剩余额度，并直接出售。</p>
              </div>
              <NButton v-if="shareQuote || shareTokenInput" size="small" quaternary @click="clearShareQuote">
                清空
              </NButton>
            </header>

            <div class="token-form">
              <input
                v-model="shareTokenInput"
                type="text"
                autocomplete="off"
                spellcheck="false"
                placeholder="粘贴分享凭据，例如 1000000000:xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                @keyup.enter="queryShareShop"
              >
              <NButton
                type="primary"
                secondary
                :loading="shareQuoteLoading"
                :disabled="!shareTokenValid || !pageActive || actionBusy"
                @click="queryShareShop"
              >
                <template #icon>
                  <span class="i-carbon-search" />
                </template>
                查询行情
              </NButton>
            </div>

            <p v-if="shareQuoteError" class="token-error">
              <span class="i-carbon-warning-alt" />
              {{ shareQuoteError }}
            </p>

            <div v-if="shareQuote" class="token-result">
              <div class="token-result__identity">
                <img v-if="shareQuote.avatar" :src="shareQuote.avatar" alt="">
                <span v-else class="token-result__avatar"><span class="i-carbon-store" /></span>
                <div>
                  <strong>{{ shareQuote.name || `铺子 ${shareQuote.gid}` }}</strong>
                  <span>GID {{ shareQuote.gid }}<template v-if="shareQuote.level"> · Lv.{{ shareQuote.level }}</template></span>
                </div>
                <span class="token-result__state" :class="{ 'is-open': shareQuote.canSell }">
                  {{ shareQuote.canSell ? '可出售' : '暂不可售' }}
                </span>
              </div>

              <div class="token-result__stats">
                <div>
                  <small>总收购价</small>
                  <strong class="is-accent">{{ amount(shareQuote.price) }}</strong>
                </div>
                <div>
                  <small>基础价</small>
                  <strong>{{ amount(shareQuote.basePrice) }}</strong>
                </div>
                <div>
                  <small>暴击加成</small>
                  <strong>+{{ amount(shareQuote.bonusPrice) }}</strong>
                </div>
                <div>
                  <small>剩余额度</small>
                  <strong>{{ amount(shareQuote.remaining) }}</strong>
                </div>
              </div>

              <div class="token-result__sell">
                <div class="sell-input-wrap">
                  <input
                    v-model="shareSellCount"
                    type="number"
                    min="1"
                    :max="shareSellMax || undefined"
                    placeholder="出售给该铺子数量"
                  >
                  <button
                    type="button"
                    class="sell-max-btn"
                    :disabled="shareSellMax <= 0 || actionBusy"
                    @click="fillShareSellAll"
                  >
                    最大 ({{ amount(shareSellMax) }})
                  </button>
                </div>
                <NButton
                  type="primary"
                  :loading="pending === 'sell'"
                  :disabled="!shareQuote.canSell || !shareSellCount || Number(shareSellCount) < 1 || Number(shareSellCount) > shareSellMax || actionBusy"
                  @click="sellToShareShop"
                >
                  出售到此铺子
                </NButton>
              </div>
              <p v-if="shareSellPreview" class="token-result__preview">
                预计获得 <b>{{ amount(shareSellPreview) }}</b> 福气币（按 {{ amount(shareQuote.price) }} / 个计算，提交前后端会再次核对实时报价）
              </p>
            </div>
          </section>
        </template>

        <template v-else>
          <!-- 兑换商店：顶部钱包汇总条 + 精选卡片网格 -->
          <section class="sweet-card exchange-summary">
            <div class="exchange-summary__wallet">
              <span class="exchange-summary__icon">
                <span class="i-carbon-currency" />
              </span>
              <div>
                <small>当前可用福气币</small>
                <strong>{{ snapshot.luckCoin?.balanceKnown ? amount(snapshot.luckCoin.balance) : '未知' }}</strong>
              </div>
            </div>
            <div class="exchange-summary__meta">
              <span>可兑档位 <b>{{ exchangeableCount }}</b> / {{ catalog.length }}</span>
              <span>活动期间限购次数不按日刷新</span>
              <span>页面可见时每 60 秒自动同步目录库存与福气币</span>
              <span>目录更新：{{ updatedTime(catalogUpdatedAt) }}（北京时间）{{ catalogStale ? ' · 已过期，暂停售兑' : '' }}</span>
            </div>
            <NButton secondary size="small" :loading="catalogLoading" :disabled="actionBusy" @click="store.loadCatalog()">
              <template #icon>
                <span class="i-carbon-renew" />
              </template>
              刷新目录
            </NButton>
          </section>

          <p v-if="catalogError || catalogStale" class="sweet-banner is-error">
            <span class="i-carbon-warning-alt" />
            <span>{{ catalogError || '目录数据已过期，请刷新后兑换。' }}</span>
          </p>

          <div v-if="catalog.length" class="catalog-grid">
            <article
              v-for="item in catalog"
              :key="item.index"
              class="sweet-card catalog-card"
              :class="{
                'is-featured': item.index === 1,
                'is-affordable': itemAffordable(item),
                'is-soldout': !item.exchangeable || inventoryRemaining(item) === '0',
              }"
            >
              <div class="catalog-card__media">
                <img v-if="item.image" :src="item.image" alt="">
                <span v-else class="catalog-placeholder">✦</span>
                <span v-if="item.index === 1" class="catalog-card__ribbon">大奖</span>
              </div>

              <div class="catalog-card__body">
                <div class="catalog-card__head">
                  <strong :title="item.nameKnown ? item.name : `兑换档位 ${item.index}`">
                    {{ item.nameKnown ? item.name : `兑换档位 ${item.index}` }}
                  </strong>
                  <span class="catalog-card__cap">剩余 {{ inventoryRemaining(item) === null ? '未知' : amount(inventoryRemaining(item)) }} / 限购 {{ amount(item.totalLimit || item.limit) }}</span>
                </div>

                <div class="catalog-card__price">
                  <b>{{ amount(item.price) }}</b>
                  <span>福气币 / 份</span>
                </div>

                <div class="catalog-card__foot">
                  <span v-if="!item.exchangeable || inventoryRemaining(item) === '0'" class="catalog-card__hint">
                    已兑换完
                  </span>
                  <span v-else-if="itemAffordable(item)" class="catalog-card__hint is-ok">
                    剩余 {{ inventoryRemaining(item) ?? '未知' }} 份；按余额最多兑 {{ itemMaxCount(item) }} 份
                  </span>
                  <span v-else-if="snapshot.luckCoin?.balanceKnown" class="catalog-card__hint">
                    还差 {{ amount(Math.max(0, Number(item.price) - luckCoinBalance)) }} 福气币
                  </span>
                  <span v-else class="catalog-card__hint">
                    余额待刷新
                  </span>

                  <NButton
                    size="small"
                    :type="itemAffordable(item) ? 'primary' : 'default'"
                    :secondary="!itemAffordable(item)"
                    :disabled="!itemAffordable(item) || actionBusy || openingExchange" :loading="openingExchange"
                    @click="openExchange(item.index)"
                  >
                    {{ !item.exchangeable || inventoryRemaining(item) === '0' ? '已兑换完' : '兑换' }}
                  </NButton>
                </div>
              </div>
            </article>
          </div>
          <div v-else-if="catalogLoading" class="sweet-state"><strong>正在读取兑换目录…</strong></div>
          <div v-else-if="catalogError || catalogStale" class="sweet-state is-error"><strong>兑换目录读取失败</strong><p>请刷新目录重试，旧数据不会用于提交兑换。</p></div>
          <div v-else class="sweet-state">
            <span class="sweet-state__icon i-carbon-catalog" />
            <strong>暂无可兑换商品</strong>
            <p>点击上方“刷新目录”重新拉取兑换商店列表。</p>
          </div>
        </template>
      </template>
    </main>

    <!-- 活动说明弹窗：顶部玩法流程图 + 分节卡片样式 -->
    <ActivityRulesDialog :open="rulesOpen" title="以薯换福 · 活动说明" @close="rulesOpen = false">
      <template #guide>
        <div class="sweet-rules-hero">
          <div class="sweet-rules-flow" aria-label="活动核心流程">
            <div class="flow-step">
              <span class="flow-step__icon">
                <img src="/activity-assets/sweet-potato/seed.svg" alt="">
              </span>
              <strong>领种种植</strong>
              <small>收获额外蜜薯</small>
            </div>
            <span class="flow-arrow i-carbon-arrow-right" aria-hidden="true" />
            <div class="flow-step">
              <span class="flow-step__icon is-warm">
                <img src="/activity-assets/sweet-potato/honey.svg" alt="">
              </span>
              <strong>铺子售卖</strong>
              <small>暴击赚福气币</small>
            </div>
            <span class="flow-arrow i-carbon-arrow-right" aria-hidden="true" />
            <div class="flow-step">
              <span class="flow-step__icon is-gold">
                <img src="/activity-assets/sweet-potato/golden-potato.svg" alt="">
              </span>
              <strong>商店兑换</strong>
              <small>换盆栽与礼包</small>
            </div>
          </div>
        </div>
      </template>

      <div class="sweet-rules-sections">
        <article v-for="section in ruleSections" :key="section.key" class="sweet-rule-card">
          <header class="sweet-rule-card__head">
            <span class="sweet-rule-card__badge">
              <span :class="section.icon" />
              {{ section.badge }}
            </span>
            <h3>{{ section.title }}</h3>
          </header>
          <ul class="sweet-rule-card__list">
            <li v-for="(line, index) in section.items" :key="index">
              {{ line }}
            </li>
          </ul>
        </article>
      </div>
    </ActivityRulesDialog>

    <NModal
      :show="recordsOpen"
      preset="card"
      title="本人小铺收购记录"
      class="sweet-modal"
      :style="{ width: 'min(680px, calc(100vw - 28px))' }"
      @update:show="recordsOpen = $event"
    >
      <div v-if="recordsLoading" class="sweet-state is-compact">
        正在读取收购记录…
      </div>
      <div v-else-if="recordsError" class="sweet-state is-compact is-error">
        {{ recordsError }}
      </div>
      <div v-else-if="!records.length" class="sweet-state is-compact">
        暂无收购记录（好友把蜜薯卖入你的铺子后将展示于此）
      </div>
      <div v-else class="records-list">
        <article v-for="(record, index) in records" :key="`${record.timestamp}-${record.gid}-${index}`" class="record-row">
          <img v-if="record.avatar" :src="record.avatar" alt="" class="record-row__avatar">
          <span v-else class="record-row__avatar is-fallback"><span class="i-carbon-user" /></span>
          <div class="record-row__who">
            <strong>{{ record.name || '好友' }} <small>Lv.{{ record.level }}</small></strong>
            <span>{{ new Date(Number(record.timestamp) * 1000).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' }) }}</span>
          </div>
          <div class="record-row__deal">
            <span>售出蜜薯 <b>{{ amount(record.count) }}</b></span>
            <small>成交 {{ amount(record.total) }} 福气币</small>
          </div>
          <div class="record-row__bonus">
            <small>铺主提成</small>
            <b>+{{ amount(record.commission) }}</b>
          </div>
        </article>
      </div>
    </NModal>

    <NModal
      :show="exchangeItem !== null"
      preset="card"
      title="兑换商品"
      class="sweet-modal"
      :style="{ width: 'min(460px, calc(100vw - 28px))' }"
      @update:show="!$event && (exchangeItem = null)"
    >
      <div v-if="exchangeTarget" class="quantity-dialog">
        <div class="quantity-dialog__head">
          <img v-if="exchangeTarget.image" :src="exchangeTarget.image" alt="">
          <div>
            <strong>{{ exchangeTarget.nameKnown ? exchangeTarget.name : `兑换档位 ${exchangeTarget.index}` }}</strong>
            <span>单价 {{ amount(exchangeTarget.price) }} 福气币 · 剩余 {{ inventoryRemaining(exchangeTarget) ?? '未知' }} 份，可选 {{ exchangeMax }} 份</span>
          </div>
        </div>

        <div class="quantity-readout">
          <b>{{ exchangeCount }}</b>
          <small>/ {{ exchangeMax }} 份</small>
          <NButton size="tiny" secondary :disabled="exchangeBlocked" @click="exchangeCount = exchangeMax">
            最大数量
          </NButton>
        </div>

        <NInputNumber :value="exchangeCount" :min="1" :max="Math.max(1, exchangeMax)" :precision="0" :disabled="exchangeBlocked" aria-label="兑换数量" @update:value="setExchangeCount" />
        <p v-if="catalogStale || catalogError || exchangeMax < 1 || !pageActive" class="sweet-banner is-warn">目录已过期、余额不足或活动已结束，请刷新核对后再兑换。</p>
        <NSlider
          :value="exchangeCount" @update:value="setExchangeCount"
          :min="1"
          :max="Math.max(1, exchangeMax)"
          :step="1"
          :disabled="exchangeBlocked"
        />

        <div class="quantity-dialog__cost">
          <span>预计消耗</span>
          <strong>{{ amount(String(Number(exchangeTarget.price) * exchangeCount)) }} <small>福气币</small></strong>
        </div>

        <footer class="quantity-dialog__foot">
          <NButton :disabled="actionBusy" @click="exchangeItem = null">
            取消
          </NButton>
          <NButton
            type="primary"
            :loading="pending === 'exchange'"
            :disabled="exchangeBlocked || exchangeCount < 1 || exchangeCount > exchangeMax"
            @click="confirmExchange"
          >
            确认兑换
          </NButton>
        </footer>
      </div>
      <div v-else class="sweet-state is-warn">该档位已不在最新目录中，请关闭弹窗后重新选择。</div>
    </NModal>
  </section>
</template>

<style scoped>
.sweet-sync-status { margin: 0 0 12px; color: var(--ui-muted); font-size: 12px; line-height: 1.7; }
/* 与 MugePage / 全站设计语言统一，采用 --ui-* 令牌，浅色/深色自动适配。 */
.sweet-page {
  display: flex;
  min-width: 0;
  flex-direction: column;
  padding-bottom: 28px;
  color: var(--ui-ink);
}

.sweet-page h1,
.sweet-page h2,
.sweet-page h3,
.sweet-page p {
  margin: 0;
}

/* 顶部标题行 */
.sweet-head {
  display: flex;
  min-height: 48px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 16px;
}

.sweet-head__lead {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 10px;
}

.sweet-head__icon {
  flex: none;
  object-fit: contain;
}

.sweet-head__text {
  min-width: 0;
}

.sweet-head h1 {
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 22px;
  font-weight: var(--fw-700);
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sweet-head p {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 2px;
  color: var(--ui-muted);
  font-size: 12px;
  white-space: nowrap;
}

.sweet-head__badge {
  margin-left: 2px;
  padding: 1px 8px;
  border-radius: 999px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: 11px;
  font-weight: var(--fw-600);
  line-height: 18px;
}

.sweet-head__badge.is-urgent {
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
}

.sweet-head__badge.is-ended {
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
}

.sweet-head__actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
}

/* 页签 */
.sweet-tabs {
  margin-top: 8px;
}

.sweet-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.sweet-tab__dot {
  position: absolute;
  top: -1px;
  right: -9px;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--ui-warning);
}

/* 主内容区 */
.sweet-body {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 14px;
  padding-top: 16px;
}

.sweet-card {
  min-width: 0;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-sm);
}

/* 状态与横幅 */
.sweet-state {
  display: flex;
  min-height: 220px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 28px 20px;
  border: 1px dashed var(--ui-border-strong);
  border-radius: var(--ui-radius-card);
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  text-align: center;
}

.sweet-state.is-compact {
  min-height: 120px;
  padding: 20px 16px;
  font-size: 13px;
}

.sweet-state.is-error {
  color: var(--ui-danger);
  border-color: color-mix(in srgb, var(--ui-danger) 35%, transparent);
  background: var(--ui-danger-soft);
}

.sweet-state__icon {
  font-size: 32px;
  opacity: 0.85;
}

.sweet-state strong {
  color: var(--ui-ink);
  font-size: 15px;
  font-weight: var(--fw-650);
}

.sweet-state p {
  max-width: 420px;
  font-size: 12px;
}

.sweet-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border-radius: var(--ui-radius-control);
  font-size: 13px;
}

.sweet-banner.is-error {
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
}

.sweet-banner.is-success {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.sweet-banner.is-warn {
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
}

/* 首屏：今日行情主卡 + 2x2 库存指标 */
.shop-hero {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1.35fr);
  gap: 14px;
}

.hero-quote {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 22px;
  background:
    radial-gradient(280px 180px at 100% 0%, color-mix(in srgb, var(--ui-warning) 16%, transparent), transparent 72%),
    radial-gradient(240px 160px at 0% 100%, color-mix(in srgb, var(--ui-primary) 12%, transparent), transparent 75%),
    var(--ui-surface);
  border-color: color-mix(in srgb, var(--ui-warning) 26%, var(--ui-border));
}

.hero-quote__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.hero-quote__kicker {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--ui-warning);
  font-size: 12px;
  font-weight: var(--fw-650);
}

.hero-quote__status {
  padding: 2px 9px;
  border-radius: 999px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: 11px;
  font-weight: var(--fw-600);
}

.hero-quote__status.is-open {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.hero-quote__value {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.hero-quote__value strong {
  color: var(--ui-ink);
  font-size: 38px;
  font-weight: var(--fw-800);
  line-height: 1.05;
  font-variant-numeric: tabular-nums;
}

.hero-quote__value span {
  color: var(--ui-muted);
  font-size: 13px;
  font-weight: var(--fw-500);
}

.hero-quote__breakdown {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.breakdown-chip {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 84px;
  padding: 8px 11px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-strong);
}

.breakdown-chip small {
  color: var(--ui-muted);
  font-size: 11px;
}

.breakdown-chip b {
  color: var(--ui-ink);
  font-size: 15px;
  font-weight: var(--fw-700);
  font-variant-numeric: tabular-nums;
}

.breakdown-chip.is-boosted {
  border-color: color-mix(in srgb, var(--ui-warning) 34%, transparent);
  background: var(--ui-warning-soft);
}

.breakdown-chip.is-boosted b {
  color: var(--ui-warning);
}

.breakdown-chip.is-quota {
  margin-left: auto;
}

.breakdown-plus {
  color: var(--ui-subtle);
  font-size: 15px;
  font-weight: var(--fw-700);
}

/* 右侧 2x2 指标卡 */
.hero-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.metric-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 6px;
  padding: 15px 16px;
}

.metric-card__top {
  display: flex;
  align-items: center;
  gap: 7px;
}

.metric-card__top small {
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-500);
}

.metric-card__img {
  width: 22px;
  height: 22px;
  flex: none;
  object-fit: contain;
}

.metric-card__icon {
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border-radius: 6px;
  font-size: 13px;
}

.metric-card__icon.is-coin {
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
}

.metric-card__icon.is-commission {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.metric-card strong {
  color: var(--ui-ink);
  font-size: 24px;
  font-weight: var(--fw-700);
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

.metric-card__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.metric-card__sub {
  color: var(--ui-subtle);
  font-size: 11px;
  line-height: 1.4;
}

/* 每日任务 & 本人出售双栏 */
.shop-actions-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.action-panel,
.token-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 18px 20px;
}

.panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.panel-head h2 {
  color: var(--ui-ink);
  font-size: 15px;
  font-weight: var(--fw-700);
  line-height: 1.35;
}

.panel-head p {
  margin-top: 3px;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.5;
}

.panel-head code {
  padding: 1px 6px;
  border-radius: 5px;
  color: var(--ui-ink);
  background: var(--ui-surface-soft);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 11px;
}

.panel-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.panel-tag {
  padding: 1px 7px;
  border: 1px solid color-mix(in srgb, var(--ui-blue) 28%, transparent);
  border-radius: 999px;
  color: var(--ui-blue);
  background: var(--ui-blue-soft);
  font-size: 11px;
  font-weight: var(--fw-600);
}

.daily-items {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.daily-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
}

.daily-item__info {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 10px;
}

.daily-item__info > div {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.daily-item__info strong {
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-650);
}

.daily-item__info span {
  color: var(--ui-muted);
  font-size: 11px;
  line-height: 1.4;
}

.daily-item__badge {
  width: 32px;
  height: 32px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 9px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: 16px;
}

.daily-item__badge.is-warm {
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
}

.daily-item__badge.is-done {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

/* 出售输入区 */
.sell-box,
.token-form,
.token-result__sell {
  display: flex;
  align-items: stretch;
  gap: 10px;
}

.sell-input-wrap {
  position: relative;
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  border: 1px solid var(--ui-border-strong);
  border-radius: var(--ui-radius-control);
  background: var(--glass-input);
  transition: border-color 0.16s ease;
}

.sell-input-wrap:focus-within {
  border-color: var(--ui-primary);
}

.sell-input-wrap input {
  width: 100%;
  min-width: 0;
  height: 36px;
  padding: 0 10px 0 12px;
  border: 0;
  color: var(--ui-ink);
  background: transparent;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  outline: none;
}

.sell-max-btn {
  flex: none;
  margin-right: 5px;
  padding: 4px 9px;
  border: 0;
  border-radius: 7px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: 11px;
  font-weight: var(--fw-600);
  white-space: nowrap;
  cursor: pointer;
}

.sell-max-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.sell-foot {
  margin-top: auto;
  padding: 9px 12px;
  border-radius: var(--ui-radius-control);
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: 12px;
}

.sell-foot b {
  color: var(--ui-ink);
  font-weight: var(--fw-700);
  font-variant-numeric: tabular-nums;
}

/* 凭据查铺预留区 */
.token-form input {
  flex: 1;
  min-width: 0;
  height: 36px;
  padding: 0 12px;
  border: 1px solid var(--ui-border-strong);
  border-radius: var(--ui-radius-control);
  color: var(--ui-ink);
  background: var(--glass-input);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12px;
  outline: none;
  transition: border-color 0.16s ease;
}

.token-form input:focus {
  border-color: var(--ui-primary);
}

.token-error {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--ui-danger);
  font-size: 12px;
}

.token-result {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
  border: 1px solid color-mix(in srgb, var(--ui-primary) 24%, var(--ui-border));
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
}

.token-result__identity {
  display: flex;
  align-items: center;
  gap: 10px;
}

.token-result__identity img,
.token-result__avatar {
  width: 38px;
  height: 38px;
  flex: none;
  border-radius: 50%;
  object-fit: cover;
}

.token-result__avatar {
  display: grid;
  place-items: center;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: 18px;
}

.token-result__identity > div {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 2px;
}

.token-result__identity strong {
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-700);
}

.token-result__identity span {
  color: var(--ui-muted);
  font-size: 11px;
}

.token-result__state {
  padding: 2px 9px;
  border-radius: 999px;
  color: var(--ui-muted);
  background: var(--ui-surface);
  font-size: 11px;
  font-weight: var(--fw-600);
}

.token-result__state.is-open {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.token-result__stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.token-result__stats > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 9px 11px;
  border: 1px solid var(--ui-border);
  border-radius: 9px;
  background: var(--ui-surface);
}

.token-result__stats small {
  color: var(--ui-muted);
  font-size: 11px;
}

.token-result__stats strong {
  color: var(--ui-ink);
  font-size: 16px;
  font-weight: var(--fw-700);
  font-variant-numeric: tabular-nums;
}

.token-result__stats strong.is-accent {
  color: var(--ui-warning);
}

.token-result__preview {
  color: var(--ui-muted);
  font-size: 12px;
}

.token-result__preview b {
  color: var(--ui-ink);
  font-weight: var(--fw-700);
}

/* 兑换商店 */
.exchange-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 24px;
  padding: 16px 20px;
}

.exchange-summary__wallet {
  display: flex;
  align-items: center;
  gap: 12px;
}

.exchange-summary__icon {
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  border-radius: 11px;
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
  font-size: 20px;
}

.exchange-summary__wallet small {
  display: block;
  color: var(--ui-muted);
  font-size: 12px;
}

.exchange-summary__wallet strong {
  color: var(--ui-ink);
  font-size: 24px;
  font-weight: var(--fw-700);
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

.exchange-summary__meta {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 18px;
  color: var(--ui-muted);
  font-size: 12px;
}

.exchange-summary__meta b {
  color: var(--ui-primary);
  font-weight: var(--fw-700);
}

.catalog-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 310px), 1fr));
  gap: 12px;
}

.catalog-card {
  display: flex;
  align-items: stretch;
  gap: 14px;
  padding: 14px 16px;
  transition:
    border-color 0.16s ease,
    box-shadow 0.16s ease,
    transform 0.16s ease;
}

.catalog-card:hover {
  border-color: color-mix(in srgb, var(--ui-primary) 34%, var(--ui-border));
  box-shadow: var(--ui-shadow-md);
  transform: translateY(-1px);
}

.catalog-card.is-featured {
  border-color: color-mix(in srgb, var(--ui-warning) 36%, var(--ui-border));
  background:
    radial-gradient(220px 120px at 100% 0%, color-mix(in srgb, var(--ui-warning) 13%, transparent), transparent 72%),
    var(--ui-surface);
}

.catalog-card.is-soldout {
  opacity: 0.65;
}

.catalog-card__media {
  position: relative;
  width: 64px;
  height: 64px;
  flex: none;
  display: grid;
  place-items: center;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.catalog-card__media img {
  width: 46px;
  height: 46px;
  object-fit: contain;
}

.catalog-placeholder {
  color: var(--ui-warning);
  font-size: 24px;
}

.catalog-card__ribbon {
  position: absolute;
  top: -6px;
  left: -6px;
  padding: 1px 6px;
  border-radius: 6px;
  color: #fff;
  background: linear-gradient(135deg, #e09a3e, #c9722d);
  font-size: 10px;
  font-weight: var(--fw-700);
  line-height: 16px;
}

.catalog-card__body {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  justify-content: space-between;
  gap: 6px;
}

.catalog-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.catalog-card__head strong {
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-700);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.catalog-card__cap {
  flex: none;
  padding: 1px 7px;
  border-radius: 999px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: 11px;
  font-weight: var(--fw-500);
}

.catalog-card__price {
  display: flex;
  align-items: baseline;
  gap: 4px;
}

.catalog-card__price b {
  color: var(--ui-warning);
  font-size: 18px;
  font-weight: var(--fw-750);
  font-variant-numeric: tabular-nums;
}

.catalog-card__price span {
  color: var(--ui-muted);
  font-size: 11px;
}

.catalog-card__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 2px;
}

.catalog-card__hint {
  overflow: hidden;
  color: var(--ui-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.catalog-card__hint.is-ok {
  color: var(--ui-primary);
  font-weight: var(--fw-600);
}

/* 活动说明弹窗美化 */
.sweet-rules-hero {
  margin-bottom: 14px;
  padding: 14px 12px;
  border: 1px solid color-mix(in srgb, var(--ui-warning) 26%, var(--ui-border));
  border-radius: 12px;
  background:
    radial-gradient(240px 120px at 100% 0%, color-mix(in srgb, var(--ui-warning) 16%, transparent), transparent 72%),
    radial-gradient(220px 120px at 0% 100%, color-mix(in srgb, var(--ui-primary) 12%, transparent), transparent 72%),
    var(--ui-surface-soft);
}

.sweet-rules-flow {
  display: grid;
  grid-template-columns: 1fr auto 1fr auto 1fr;
  align-items: center;
  gap: 6px;
}

.flow-step {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  text-align: center;
}

.flow-step__icon {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--ui-primary) 26%, var(--ui-border));
  border-radius: 12px;
  background: var(--ui-surface-strong);
  box-shadow: var(--ui-shadow-sm);
}

.flow-step__icon.is-warm {
  border-color: color-mix(in srgb, var(--ui-warning) 32%, var(--ui-border));
}

.flow-step__icon.is-gold {
  border-color: color-mix(in srgb, var(--ui-warning) 44%, var(--ui-border));
  background: var(--ui-warning-soft);
}

.flow-step__icon img {
  width: 28px;
  height: 28px;
  object-fit: contain;
}

.flow-step strong {
  color: var(--ui-ink);
  font-size: 12px;
  font-weight: var(--fw-700);
}

.flow-step small {
  color: var(--ui-muted);
  font-size: 11px;
}

.flow-arrow {
  color: var(--ui-warning);
  font-size: 16px;
  opacity: 0.78;
}

.sweet-rules-sections {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sweet-rule-card {
  padding: 12px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.sweet-rule-card__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.sweet-rule-card__badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: 11px;
  font-weight: var(--fw-700);
}

.sweet-rule-card__head h3 {
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-650);
}

.sweet-rule-card__list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding-left: 16px;
  color: var(--ui-muted);
  font-size: 12.5px;
  line-height: 1.65;
}

.sweet-rule-card__list li::marker {
  color: var(--ui-primary);
}

/* 收购记录弹窗 */
.records-list {
  display: flex;
  max-height: min(62vh, 480px);
  flex-direction: column;
  gap: 8px;
  overflow-y: auto;
}

.record-row {
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 12px;
  padding: 11px 13px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
}

.record-row__avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  object-fit: cover;
}

.record-row__avatar.is-fallback {
  display: grid;
  place-items: center;
  color: var(--ui-muted);
  background: var(--ui-surface);
}

.record-row__who,
.record-row__deal,
.record-row__bonus {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.record-row__who {
  min-width: 0;
}

.record-row__who strong {
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-650);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.record-row__who strong small {
  color: var(--ui-muted);
  font-size: 11px;
  font-weight: var(--fw-500);
}

.record-row__who span,
.record-row__deal small,
.record-row__bonus small {
  color: var(--ui-muted);
  font-size: 11px;
}

.record-row__deal {
  text-align: right;
  font-size: 12px;
  color: var(--ui-ink);
}

.record-row__bonus {
  min-width: 72px;
  padding: 5px 10px;
  border-radius: 8px;
  background: var(--ui-primary-soft);
  text-align: right;
}

.record-row__bonus b {
  color: var(--ui-primary);
  font-size: 14px;
  font-weight: var(--fw-700);
  font-variant-numeric: tabular-nums;
}

/* 兑换数量弹窗 */
.quantity-dialog {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.quantity-dialog__head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.quantity-dialog__head img {
  width: 44px;
  height: 44px;
  padding: 6px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
  object-fit: contain;
}

.quantity-dialog__head > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.quantity-dialog__head strong {
  color: var(--ui-ink);
  font-size: 15px;
  font-weight: var(--fw-700);
}

.quantity-dialog__head span {
  color: var(--ui-muted);
  font-size: 12px;
}

.quantity-readout {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.quantity-readout b {
  color: var(--ui-ink);
  font-size: 28px;
  font-weight: var(--fw-800);
  font-variant-numeric: tabular-nums;
}

.quantity-readout small {
  margin-right: auto;
  color: var(--ui-muted);
  font-size: 13px;
}

.quantity-dialog__cost {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 10px 12px;
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
  font-size: 12px;
}

.quantity-dialog__cost strong {
  color: var(--ui-warning);
  font-size: 18px;
  font-weight: var(--fw-750);
  font-variant-numeric: tabular-nums;
}

.quantity-dialog__cost small {
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-500);
}

.quantity-dialog__foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

@media (max-width: 1024px) {
  .shop-hero {
    grid-template-columns: 1fr;
  }

  .shop-actions-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 640px) {
  .sweet-head {
    display: grid;
    grid-template-columns: auto 32px minmax(0, 1fr) auto;
    gap: 4px 8px;
    padding-top: 12px;
  }

  .sweet-head__lead,
  .sweet-head__text {
    display: contents;
  }

  .sweet-head__icon {
    grid-area: 1 / 2;
    width: 30px;
    height: 36px;
  }

  .sweet-head h1 {
    grid-area: 1 / 3;
    font-size: 19px;
  }

  .sweet-head__actions {
    grid-area: 1 / 4;
  }

  .sweet-head p {
    grid-area: 2 / 2 / auto / -1;
    flex-wrap: wrap;
    margin-top: 0;
    white-space: normal;
  }

  .sweet-head__rules-label {
    display: none;
  }

  .hero-quote {
    padding: 16px;
  }

  .hero-quote__value strong {
    font-size: 32px;
  }

  .breakdown-chip.is-quota {
    margin-left: 0;
  }

  .metric-card {
    padding: 13px;
  }

  .metric-card strong {
    font-size: 20px;
  }

  .action-panel,
  .token-panel {
    padding: 15px;
  }

  .sell-box,
  .token-form,
  .token-result__sell {
    flex-direction: column;
  }

  .token-result__stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .record-row {
    grid-template-columns: 34px minmax(0, 1fr);
    gap: 8px 10px;
  }

  .record-row__deal,
  .record-row__bonus {
    grid-column: 2 / -1;
    text-align: left;
  }
}
</style>
