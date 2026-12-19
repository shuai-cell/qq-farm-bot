<script setup lang="ts">
import type { TravelActivityDto, TravelCardDto, TravelCardHolderDto, TravelCollectionDto, TravelDiaryDto } from '@/stores/travel'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { travelCardAskBlockReason, travelCardGiftBlockReason } from '@/utils/travel-card-actions'
import { travelAsset } from './assets'

const props = defineProps<{
  activity: TravelActivityDto | null
  /** 好友持卡缓存（cardId → 好友列表），由页面按需拉取 */
  cardHolders?: Record<string, TravelCardHolderDto[]>
  holderErrors?: Record<string, string>
  disabled?: boolean
  cardInbox?: TravelActivityDto['cardInbox']
  pending?: Record<string, boolean>
  /** memory = 明信片册/文创藏品；diary = 拆出来的游历日记页（结构共用，样式不必复制） */
  section?: 'memory' | 'diary'
}>()
const emit = defineEmits<{
  'unlock-card': [string]
  'load-holders': [string]
  'ask-card': [cardId: string, uid: string]
  'claim-gift': [giftId: string]
  'gift-card': [cardId: string, uid: string]
  'respond-card': [giftId: string, accept: boolean]
  'claim-rewards': []
  'clear-new': []
}>()

/** 旅行纪念两个分册：明信片册 / 文创藏品（游戏里就是这两个 tab） */
const tab = ref<'cards' | 'collections'>('cards')
const expanded = ref(false)
const PREVIEW = 10
/** 点开的明信片：只存 id，详情从最新 activity 里取，解锁成功后能立刻变成「已收录」 */
const pickedCardId = ref('')
/** 点开的藏品：详情弹层（描述 + 效果 + 获取途径） */
const pickedCollection = ref<TravelCollectionDto | null>(null)
function openCard(card: TravelCardDto) {
  pickedCardId.value = card.id
  pickedCollection.value = null
  emit('load-holders', card.id)
}
function openCollection(item: TravelCollectionDto) {
  pickedCollection.value = item
  pickedCardId.value = ''
}
/** 点开的游历日记：存下标，配合 diaries 做上一封/下一封 */
const diaryIndex = ref(-1)
const diaryFilter = ref<'all' | 'together' | 'solo'>('all')
const diaryFilters = { all: '全部', together: '好友同游', solo: '独自游历' }
const diaryError = computed(() => props.activity?.warnings?.includes('游历日记读取失败'))
const diaryGroups = computed(() => {
  const all = props.activity?.diaries ?? []
  return { all, together: all.filter(entry => entry.together), solo: all.filter(entry => !entry.together) }
})
const diaries = computed<TravelDiaryDto[]>(() => diaryGroups.value[diaryFilter.value])
function openDiary(index: number) {
  diaryIndex.value = index
  pickedCardId.value = ''
  pickedCollection.value = null
}
function stepDiary(step: number) {
  const next = diaryIndex.value + step
  if (next >= 0 && next < diaries.value.length)
    diaryIndex.value = next
}
function closeDetail() {
  pickedCardId.value = ''
  pickedCollection.value = null
  diaryIndex.value = -1
}
watch([() => props.section, tab, diaryFilter], closeDetail)
watch(() => props.activity, (current) => {
  if (!current)
    closeDetail()
})
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape')
    closeDetail()
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
/** 加载失败的卡面回落到首字水印，避免出现裂图 */
const failedCards = ref(new Set<string>())
function markFailed(id: string) {
  failedCards.value = new Set(failedCards.value).add(id)
}
/** 日记顶部的官方场景插画：extraRes 的 petTravelRecord/topBg（小狗、行李箱、车站） */
const DIARY_ART = travelAsset('img_petTravelRecord_topBg')
/**
 * 奖励图标是服务端 itemDto 给的完整 URL（/game-config/seed_images_named/...），
 * 不是 travelAsset 的图名；个别道具没有图标文件，加载失败就回落成首字文字牌。
 */
const failedLoot = ref(new Set<string>())
function lootKey(item: { id: string }, index: number) {
  return `${item.id}-${index}`
}
function markLootFailed(item: { id: string }, index: number) {
  failedLoot.value = new Set(failedLoot.value).add(lootKey(item, index))
}

const cards = computed<TravelCardDto[]>(() => props.activity?.collection.cards ?? [])
const pickedCard = computed<TravelCardDto | null>(() => (
  pickedCardId.value ? cards.value.find(card => card.id === pickedCardId.value) ?? null : null
))
const owned = computed(() => props.activity?.collection.owned ?? 0)
const total = computed(() => props.activity?.collection.total ?? 0)
const filter = ref<'all' | 'missing' | 'exchange' | 'gift'>('all')
const groups = computed(() => ({
  all: cards.value,
  missing: cards.value.filter(card => !card.owned),
  exchange: cards.value.filter(card => !card.owned && card.canExchange && card.cost > 0 && props.activity?.bagAvailable && fragmentCount.value >= card.cost),
  gift: cards.value.filter(card => card.owned && card.count > 1),
}))
const filters = { all: '全部', missing: '未收录', exchange: '可兑换', gift: '有多张' }
const visibleCards = computed(() => (expanded.value ? groups.value[filter.value] : groups.value[filter.value].slice(0, PREVIEW)))
const hiddenCount = computed(() => Math.max(0, groups.value[filter.value].length - PREVIEW))
const unreadCount = computed(() => cards.value.filter(card => card.owned && card.isNew).length)
const claimable = computed(() => props.activity?.collection.rewards.filter(row => row.state === 'claimable').length ?? 0)
const busy = computed(() => !!props.disabled || !props.activity?.active || props.activity.cardBookAvailable !== true
  || Object.entries(props.pending || {}).some(([key, pending]) => pending && !key.startsWith('cardHolders:')))
const requests = computed(() => props.cardInbox?.requests ?? [])
const cardById = (id: string) => cards.value.find(card => card.id === id)
const giftReason = (id: string) => travelCardGiftBlockReason(props.activity, cardById(id))
const search = ref('')
watch(pickedCardId, () => { search.value = '' })
const pickedDiary = computed<TravelDiaryDto | null>(() => diaries.value[diaryIndex.value] ?? null)
/** 日记时间：服务端给 Unix 秒，按浏览器本地时区显示成 2026.12.11 18:20 */
function diaryTime(ts: number) {
  if (!ts)
    return ''
  const date = new Date(ts * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
const collections = computed(() => props.activity?.collections ?? [])
const ownedCollections = computed(() => collections.value.filter(item => item.owned).length)
const cardChip = computed(() => props.activity?.cardChip ?? null)
/** 每日赠送 / 索要剩余次数（GetDailyQuota：{giveLeft:3, askLeft:1}） */
const quota = computed(() => props.activity?.cardQuota ?? null)
const fragmentCount = computed(() => cardChip.value?.count ?? 0)
const costRange = computed(() => {
  const costs = cards.value.filter(card => card.canExchange && card.cost > 0).map(card => card.cost)
  if (!costs.length)
    return ''
  const min = Math.min(...costs)
  const max = Math.max(...costs)
  return min === max ? `${min} 个` : `${min}~${max} 个`
})
/** 当前弹层这张卡的好友持卡列表 */
const holders = computed<TravelCardHolderDto[]>(() => {
  const card = pickedCard.value
  if (!card)
    return []
  const rows = props.cardHolders?.[card.id] ?? []
  const query = search.value.trim().toLowerCase()
  return rows.filter(row => !query || row.uid.includes(query) || holderName(row.uid).toLowerCase().includes(query))
    .sort((a, b) => card.owned ? a.count - b.count : b.count - a.count)
})
const holdersLoading = computed(() => !!props.pending?.[`cardHolders:${pickedCardId.value}`])
const holderError = computed(() => props.holderErrors?.[pickedCardId.value] || '')
const holdersKnown = computed(() => Array.isArray(props.cardHolders?.[pickedCardId.value]))
const unlocking = computed(() => !!props.pending?.unlockCard)
const asking = computed(() => !!props.pending?.askCard)
function askReason(holder?: TravelCardHolderDto) {
  return travelCardAskBlockReason(props.activity, pickedCard.value, holder, {
    disabled: busy.value,
    holdersKnown: holdersKnown.value,
    holdersLoading: holdersLoading.value,
    holderError: holderError.value,
    pending: asking.value,
  })
}
function ask(holder: TravelCardHolderDto) {
  if (pickedCard.value && !askReason(holder))
    emit('ask-card', pickedCard.value.id, holder.uid)
}
watch(() => props.disabled, (disabled, previous) => {
  if (!disabled && previous && pickedCardId.value)
    emit('load-holders', pickedCardId.value)
})

/** 好友头像占位色：按 uid 取一个稳定色，列表里不至于全一个样 */
const HOLDER_TONES = ['#8a7cb8', '#5f9a86', '#cf8b3f', '#c1605a', '#6a8fb8']
function holderTone(uid: string) {
  const sum = String(uid).split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0)
  return HOLDER_TONES[sum % HOLDER_TONES.length]
}

/** 好友昵称：从同游邀请列表里按 uid 找，找不到就显示 uid 尾号 */
function holderName(uid: string) {
  const sent = props.activity?.invites?.sent ?? []
  const received = props.activity?.invites?.received ?? []
  const hit = [...sent, ...received].find(row => row.uid === uid)
  return hit?.nickname || `好友 ${String(uid).slice(-4)}`
}

function canUnlock(card: TravelCardDto) {
  return !busy.value && props.activity?.active && props.activity.cardBookAvailable === true
    && props.activity.bagAvailable === true && !card.owned && card.canExchange && card.cost > 0 && fragmentCount.value >= card.cost
}
function fragPercent(card: TravelCardDto) {
  if (!card.cost)
    return 0
  return Math.min(100, Math.round((fragmentCount.value / card.cost) * 100))
}
function unlockLabel(card: TravelCardDto) {
  if (!props.activity?.cardBookAvailable || !props.activity.bagAvailable)
    return '卡册或背包未读取'
  if (card.owned)
    return '已收录'
  if (!card.canExchange)
    return '不可兑换'
  if (!card.cost)
    return '不可解锁'
  if (fragmentCount.value < card.cost)
    return `还差 ${card.cost - fragmentCount.value} 个碎片`
  return `解锁（${card.cost} 碎片）`
}

const RARITY_TONE: Record<number, string> = {
  1: 'sand',
  2: 'jade',
  3: 'amber',
  4: 'violet',
  5: 'crimson',
}

function tone(card: TravelCardDto) {
  return RARITY_TONE[card.rarity] || 'sand'
}

function artStyle(card: TravelCardDto) {
  const initial = card.name.slice(0, 1)
  return {
    '--card-tone': `var(--chuanshu-${tone(card)})`,
    '--card-initial': `"${initial}"`,
  }
}

function stars(count: number) {
  return '★'.repeat(Math.max(1, Math.min(5, count || 1)))
}
</script>

<template>
  <div class="memory">
    <!-- 游历日记拆成独立 tab 后的专属视图；详情弹层在底部共用 -->
    <div v-if="section === 'diary'" class="memory__body memory__body--single memory__diary">
      <aside class="memory__side">
        <section class="panel">
          <header class="panel__head panel__head--tight">
            <div class="panel__title">
              <h3>游历日记</h3>
            </div>
            <span class="panel__count">{{ diaryError ? '待刷新' : `${diaries.length} 条` }}</span>
          </header>
          <div v-if="diaryGroups.all.length" class="book-filters" role="group" aria-label="按游历方式筛选日记">
            <button v-for="(label, key) in diaryFilters" :key="key" type="button" :aria-pressed="diaryFilter === key" @click="diaryFilter = key">
              {{ label }} {{ diaryGroups[key].length }}
            </button>
          </div>
          <p v-if="diaryError" role="alert" class="hint">游历日记读取失败，请刷新重试。</p>
          <div v-else-if="diaries.length" class="diary-list">
            <button
              v-for="(diary, index) in diaries"
              :key="diary.createdAt"
              type="button"
              class="diary"
              @click="openDiary(index)"
            >
              <span class="diary__icon">
                <i class="diary__flap" />
              </span>
              <span class="diary__body">
                <span class="diary__title">{{ diary.text || `${diary.city || '川蜀'}的一页` }}</span>
                <span class="diary__meta">
                  <em v-if="diary.together" class="diary__tag">同游</em>
                  <span>{{ diaryTime(diary.createdAt) }}</span>
                </span>
              </span>
              <span v-if="diary.secondCity" class="diary__stamp">双地点</span>
            </button>
          </div>
          <div v-else class="diary-empty">
            <span class="diary-empty__mark">♪</span>
            <template v-if="diaryGroups.all.length">
              <b>暂无{{ diaryFilters[diaryFilter] }}日记</b>
              <button class="holders__retry" type="button" @click="diaryFilter = 'all'">查看全部日记</button>
            </template>
            <template v-else>
              <b>还没有日记</b>
              <p>宠物第一次归家后，旅行足迹会出现在这里。</p>
            </template>
          </div>
        </section>
      </aside>
    </div>

    <template v-if="section !== 'diary'">
    <div class="memory__tabs" role="tablist">
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'cards'"
        class="memory__tab"
        :class="{ 'memory__tab--on': tab === 'cards' }"
        @click="tab = 'cards'"
      >
        明信片册
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'collections'"
        class="memory__tab"
        :class="{ 'memory__tab--on': tab === 'collections' }"
        @click="tab = 'collections'"
      >
        文创藏品
      </button>
    </div>

    <div v-if="tab === 'cards'" class="memory__body">
    <div class="memory__main">
      <p v-if="cardInbox && !cardInbox.available" class="hint" role="status">收件箱数据不完整，请刷新后核对。</p>
      <section v-if="requests.length" class="panel gifts">
        <header class="panel__head panel__head--tight">
          <div class="panel__title"><h3>好友索要</h3><p>同意将赠出 1 张，至少保留 1 张。</p></div>
          <span class="panel__count">{{ requests.length }} 条</span>
        </header>
        <article v-for="req in requests" :key="req.giftId" class="gift-row request-row">
          <span class="gift-row__info">
            <b>{{ req.senderName || holderName(req.senderUid) }} · {{ cardById(req.cardId)?.name || req.cardId }}</b>
            <small>{{ req.acceptBlocked ? '已尝试同意，请核对库存，勿重复赠送' : giftReason(req.cardId) || `持有 ${cardById(req.cardId)?.count} 张` }}</small>
          </span>
          <button type="button" class="holders__retry" :disabled="busy" @click="emit('respond-card', req.giftId, false)">拒绝</button>
          <button type="button" class="holders__ask" :disabled="busy || req.acceptBlocked || !!giftReason(req.cardId)" @click="emit('respond-card', req.giftId, true)">同意赠送</button>
        </article>
      </section>
      <section v-if="cardInbox?.gifts?.length" class="panel gifts">
        <header class="panel__head panel__head--tight">
          <div class="panel__title"><h3>好友赠卡</h3><p>{{ cardInbox.available ? '待处理的赠卡' : '收到通知的赠卡记录；列表可能不完整' }}</p></div>
          <span class="panel__count">{{ cardInbox.gifts.length }} 张</span>
        </header>
        <article v-for="gift in cardInbox.gifts" :key="gift.giftId" class="gift-row">
          <span class="gift-row__stamp">片</span>
          <span class="gift-row__info"><b>{{ gift.senderName || `好友 ${String(gift.senderUid).slice(-4)}` }}</b><small>{{ cards.find(card => card.id === gift.cardId)?.name || `明信片 #${gift.cardId}` }}</small></span>
          <button type="button" class="holders__ask" :disabled="disabled || !activity?.active || activity.cardBookAvailable !== true || activity.cardCapabilities?.claimGift !== true || gift.claimSubmitted || !!props.pending?.[`claimGift:${gift.giftId}`]" :title="gift.claimSubmitted ? '此赠卡已提交领取，等待服务端确认' : activity?.cardCapabilities?.claimGift !== true ? '领取能力尚未确认' : '领取后刷新卡册确认收录'" @click="emit('claim-gift', gift.giftId)">{{ gift.claimSubmitted ? '已提交' : props.pending?.[`claimGift:${gift.giftId}`] ? '领取中…' : '领取' }}</button>
        </article>
      </section>
      <section class="panel">
        <header class="panel__head">
          <div class="panel__title">
            <h3>四川图鉴</h3>
            <p>未收录的卡可用碎片兑换或向好友索要，多余的卡可赠送。</p>
          </div>
          <div class="panel__stat">
            <b>{{ activity?.cardBookAvailable ? owned : '—' }}</b><i>/</i><span>{{ total }} 种</span>
          </div>
        </header>

        <p v-if="quota" class="hint">
          今日还可赠送 {{ quota.giveLeft }} · 索要 {{ quota.askLeft }}
        </p>
        <p v-else class="hint">
          今日额度暂未取到，稍后刷新看看
        </p>

        <!-- 卡牌碎片·川蜀：用于兑换川蜀明信片卡牌，背包里 1010 的数量 -->
        <div v-if="cardChip" class="chip">
          <img v-if="cardChip.image" class="chip__art" :src="travelAsset(cardChip.image)" alt="">
          <div class="chip__text">
            <b>{{ cardChip.name }}</b>
            <small>{{ cardChip.desc || '用于兑换川蜀获取的明信片卡牌。' }}</small>
            <small v-if="costRange" class="chip__cost">解锁一张需 {{ costRange }} 碎片</small>
          </div>
          <span class="chip__count">持有 <b>{{ activity?.bagAvailable ? cardChip.count : '—' }}</b></span>
        </div>
        <div class="book-filters" aria-label="明信片筛选">
          <button v-for="(label, key) in filters" :key="key" type="button" :aria-pressed="filter === key" @click="filter = key; expanded = false">
            {{ label }} {{ activity?.cardBookAvailable && (key !== 'exchange' || activity.bagAvailable) ? groups[key].length : '—' }}
          </button>
          <button v-if="unreadCount" type="button" :disabled="busy" @click="emit('clear-new')">
            {{ pending?.clearNewCards ? '标记中…' : `标记 ${unreadCount} 张新卡为已读` }}
          </button>
        </div>
        <div class="cards">
          <article
            v-for="card in visibleCards"
            :key="card.id"
            class="card"
            :class="{ 'card--owned': card.owned }"
            role="button"
            tabindex="0"
            @click="openCard(card)"
            @keydown.enter="openCard(card)"
            @keydown.space.prevent="openCard(card)"
          >
            <div class="card__art" :style="artStyle(card)">
              <img
                v-if="card.image && !failedCards.has(card.id)"
                class="card__art-img"
                :src="travelAsset(card.image)"
                alt=""
                loading="lazy"
                @error="markFailed(card.id)"
              >
              <span v-else class="card__watermark" />
              <span class="card__stars">{{ stars(card.star) }}</span>
            </div>
            <div class="card__meta">
              <b><small v-if="card.isNew" class="card__new">新</small>{{ card.name }}</b>
              <span class="card__line">
                <span class="card__city">{{ card.city || '四川' }}</span>
                <span class="card__stars-text">{{ stars(card.star) }}</span>
              </span>
              <span class="card__state">{{ !activity?.cardBookAvailable ? '状态未知' : card.owned ? (card.count > 1 ? `可赠送 · ×${card.count}` : '已收录') : card.canExchange && card.cost > 0 ? `${canUnlock(card) ? '可兑换' : '碎片'} ${card.cost}` : '未收录' }}</span>
            </div>
          </article>
          <div v-if="!visibleCards.length" class="empty">
            {{ !activity?.cardBookAvailable || (filter === 'exchange' && !activity.bagAvailable) ? '暂时无法读取卡册或背包' : '暂无符合条件的明信片' }}
          </div>
        </div>

        <button v-if="hiddenCount" type="button" class="more" @click="expanded = !expanded">
          <span>{{ expanded ? '收起图鉴' : `其余 ${hiddenCount} 张明信片` }}</span>
          <i :class="{ 'more__arrow--open': expanded }" />
        </button>
      </section>
    </div>

    <aside class="memory__side">
      <section class="panel">
        <header class="panel__head panel__head--tight">
          <div class="panel__title">
            <h3>搜集奖励</h3>
            <p>已收录 {{ activity?.cardBookAvailable ? owned : '—' }} / {{ total }} 种明信片</p>
          </div>
        </header>
        <button type="button" class="book-claim" :disabled="busy || !claimable" @click="emit('claim-rewards')">
          {{ pending?.claimCardRewards ? '领取中…' : claimable ? `一键领取 · ${claimable} 档` : !activity?.cardBookAvailable ? '待刷新' : '暂无可领取奖励' }}
        </button>
        <ul class="rewards">
          <li v-for="row in activity?.collection.rewards ?? []" :key="row.target" class="rewards__row">
            <span class="rewards__icon">
              <img v-if="row.item.image" :src="row.item.image" :alt="row.item.name" @error="markLootFailed(row.item, 0)">
              <span v-if="!row.item.image || failedLoot.has(lootKey(row.item, 0))">{{ row.item.name.slice(0, 1) }}</span>
            </span>
            <div class="rewards__text">
              <b>{{ row.item.name }}</b>
              <small>×{{ row.item.count }}</small>
            </div>
            <div class="rewards__need">
              <b>{{ row.target }} 种</b>
              <small :data-state="row.state">{{ row.state === 'claimed' ? '已领取' : row.state === 'claimable' ? '可领取' : row.state === 'locked' ? `还差 ${Math.max(0, row.target - owned)} 种` : '状态未知' }}</small>
            </div>
          </li>
        </ul>
      </section>

    </aside>
    </div>

    <div v-else class="memory__body memory__body--single">
      <section class="panel">
        <header class="panel__head">
          <div class="panel__title">
            <h3>{{ collections[0]?.series || '文创藏品' }}</h3>
            <p>川蜀纪行限定文创，全部收进珍藏室。</p>
          </div>
          <div class="panel__stat">
            <b>{{ ownedCollections }}</b><i>/</i><span>{{ collections.length }} 件</span>
          </div>
        </header>

        <div class="collects">
          <article
            v-for="item in collections"
            :key="item.id"
            class="collect"
            :class="{ 'collect--owned': item.owned }"
            :style="item.rarityColor ? { '--collect-tone': `#${item.rarityColor}` } : null"
            role="button"
            tabindex="0"
            @click="openCollection(item)"
            @keydown.enter="openCollection(item)"
            @keydown.space.prevent="openCollection(item)"
          >
            <div class="collect__art">
              <img v-if="item.image" :src="travelAsset(item.image)" alt="" loading="lazy">
              <span v-else class="collect__mark">藏</span>
            </div>
            <b class="collect__name">{{ item.name }}</b>
            <small class="collect__state">{{ item.owned ? (item.count > 1 ? `已收录 ×${item.count}` : '已收录') : '未收集' }}</small>
          </article>
          <div v-if="!collections.length" class="empty">
            还没有藏品数据
          </div>
        </div>

        <p v-if="collections.length" class="collects__hint">
          点击任意藏品查看描述与获取途径
        </p>
      </section>
    </div>

    <!-- 明信片详情：文案 / 碎片解锁 / 好友持卡 -->
    <Teleport to="body">
      <div v-if="pickedCard || pickedCollection" class="sview" @click.self="closeDetail">
        <div
          v-if="pickedCard"
          class="sview__card sview__card--card"
          role="dialog"
          aria-modal="true"
          :aria-label="pickedCard.name"
        >
          <button type="button" class="sview__close" aria-label="关闭" @click="closeDetail">
            ×
          </button>
          <div class="sview__art sview__art--card" :class="{ 'is-locked': !pickedCard.owned }">
            <img
              v-if="pickedCard.image && !failedCards.has(pickedCard.id)"
              :src="travelAsset(pickedCard.image)"
              alt=""
              @error="markFailed(pickedCard.id)"
            >
            <span v-else class="collect__mark">片</span>
            <span v-if="!pickedCard.owned" class="sview__locked">你还没有这张明信片哦</span>
            <span class="sview__star">{{ stars(pickedCard.star) }}</span>
          </div>
          <div class="sview__body">
            <div class="sview__tags">
              <span class="sview__tag">{{ pickedCard.city || '四川' }}</span>
              <span class="sview__tag sview__tag--soft">{{ pickedCard.owned ? '已收录' : '未收录' }}</span>
            </div>
            <h3>{{ pickedCard.name }}</h3>
            <p class="sview__desc">
              {{ pickedCard.desc || '这张明信片还没有配文案。' }}
            </p>

            <!-- 碎片进度：解锁这张卡要多少、现在有多少 -->
            <div v-if="!pickedCard.owned && activity?.bagAvailable && pickedCard.canExchange" class="frag">
              <div class="frag__head">
                <span>卡牌碎片 · 川蜀</span>
                <b>{{ fragmentCount }}<i>/{{ pickedCard.cost || '—' }}</i></b>
              </div>
              <div class="frag__bar">
                <i :style="{ width: `${fragPercent(pickedCard)}%` }" :class="{ 'frag__fill--ok': canUnlock(pickedCard) }" />
              </div>
            </div>

            <div v-if="!pickedCard.owned" class="acts">
              <button
                type="button"
                class="act act--main"
                :disabled="!canUnlock(pickedCard) || unlocking"
                @click="emit('unlock-card', pickedCard.id)"
              >
                {{ unlocking ? '解锁中…' : unlockLabel(pickedCard) }}
              </button>
            </div>
            <p v-else class="sview__quota">持有 {{ pickedCard.count }} 张 · {{ giftReason(pickedCard.id) || '每次赠出 1 张' }}</p>

            <!-- 好友持卡：谁有这张卡，索要前先看这里 -->
            <div class="holders">
              <div class="holders__head">
                <span>{{ pickedCard.owned ? '赠送给好友' : '向好友索要' }}</span>
                <b v-if="!holdersLoading && holdersKnown">{{ holders.length }} 人</b>
                <b v-else>查询中…</b>
                <button type="button" class="holders__retry" :disabled="disabled || holdersLoading || asking" @click="emit('load-holders', pickedCard.id)">刷新</button>
              </div>
              <input v-if="holdersKnown" v-model="search" class="friend-search" type="search" placeholder="搜索好友昵称或 UID" aria-label="搜索好友昵称或 UID">
              <ul v-if="holders.length" class="holders__list">
                <li v-for="row in holders" :key="row.uid" class="holders__row">
                  <span class="holders__avatar" :style="{ background: holderTone(row.uid) }">{{ holderName(row.uid).slice(0, 1) }}</span>
                  <span class="holders__name" :title="`UID ${row.uid}`">{{ holderName(row.uid) }}</span>
                  <span class="holders__count">×{{ row.count }}</span>
                  <button v-if="pickedCard.owned" type="button" class="holders__ask" :disabled="busy || holdersLoading || !!holderError || !!giftReason(pickedCard.id)" @click="emit('gift-card', pickedCard.id, row.uid)">{{ pending?.giftCard ? '赠送中…' : '赠送' }}</button>
                  <button v-else type="button" class="holders__ask" :disabled="!!askReason(row)" :title="askReason(row) || `向${holderName(row.uid)}索要这张明信片`" @click="ask(row)">{{ asking ? '发送中…' : '索要' }}</button>
                </li>
              </ul>
              <p v-if="holderError" class="holders__empty" role="alert">{{ holderError }}</p>
              <p v-else-if="!holdersLoading && holdersKnown && !holders.length" class="holders__empty">
                {{ search ? '未找到匹配的好友' : pickedCard.owned ? '暂无可选好友' : '暂时没有好友持有这张明信片' }}
              </p>
              <p v-if="!pickedCard.owned && holders.length && askReason(holders[0])" class="holders__empty">{{ askReason(holders[0]) }}</p>
            </div>

            <p class="sview__quota">
              今日还可赠送 {{ quota?.giveLeft ?? '—' }} · 索要 {{ quota?.askLeft ?? '—' }}
            </p>
          </div>
        </div>

        <div v-else-if="pickedCollection" class="sview__card" role="dialog" aria-modal="true" :aria-label="pickedCollection.name">
          <button type="button" class="sview__close" aria-label="关闭" @click="closeDetail">
            ×
          </button>
          <div
            class="sview__art"
            :style="pickedCollection.rarityColor ? { '--collect-tone': `#${pickedCollection.rarityColor}` } : null"
          >
            <img v-if="pickedCollection.image" :src="travelAsset(pickedCollection.image)" alt="">
            <span v-else class="collect__mark">藏</span>
            <span class="sview__star">{{ stars(pickedCollection.rarity) }}</span>
          </div>
          <div class="sview__body">
            <div class="sview__tags">
              <span class="sview__tag">{{ pickedCollection.series || '蜀不胜数' }}</span>
              <span class="sview__tag sview__tag--soft">{{ pickedCollection.owned ? '已收录' : '未收集' }}</span>
            </div>
            <h3>{{ pickedCollection.name }}</h3>
            <p v-if="pickedCollection.effectDesc" class="sview__effect">
              {{ pickedCollection.effectDesc }}
            </p>
            <p class="sview__desc">
              {{ pickedCollection.desc || '暂无藏品描述。' }}
            </p>
            <dl class="sview__rows">
              <div>
                <dt>获取途径</dt>
                <dd>{{ pickedCollection.wayDesc || '川蜀旅途中随机获得' }}</dd>
              </div>
              <div>
                <dt>陈列位置</dt>
                <dd>珍藏室 · {{ pickedCollection.series || '蜀不胜数' }}系列</dd>
              </div>
              <div v-if="pickedCollection.owned">
                <dt>持有数量</dt>
                <dd>{{ pickedCollection.count }} 件</dd>
              </div>
            </dl>
          </div>
        </div>
      </div>
    </Teleport>
    </template>

    <!-- 游历日记详情：正文 + 本次收获 + 上一封/下一封（游戏里就是翻页的结算单） -->
    <Teleport to="body">
      <div v-if="pickedDiary" class="dview" @click.self="closeDetail">
        <div class="dview__card" role="dialog" aria-modal="true" aria-label="游历日记">
          <div class="dview__art">
            <img :src="DIARY_ART" alt="宠物们带着行囊在车站等候出发">
          </div>
          <button type="button" class="dview__close" aria-label="关闭" @click="closeDetail">
            ×
          </button>
          <header class="dview__head">
            <span class="dview__paw" aria-hidden="true" />
            <h3>游历日记</h3>
          </header>
          <div class="dview__meta">
            <span>{{ pickedDiary.city || '川蜀' }}</span>
            <span v-if="pickedDiary.secondCity">{{ pickedDiary.secondCity }}</span>
            <span>{{ pickedDiary.dateText || diaryTime(pickedDiary.createdAt) }}</span>
            <span v-if="pickedDiary.weather">{{ pickedDiary.weather }}</span>
            <span v-if="pickedDiary.dogName">{{ pickedDiary.dogName }}</span>
            <em v-if="pickedDiary.together" class="dview__tag">同游 · {{ pickedDiary.companionName }}</em>
          </div>
          <p class="dview__text">
            <template v-for="(seg, i) in pickedDiary.segments" :key="i">
              <b v-if="seg.bold" :style="seg.color ? { color: seg.color } : undefined">{{ seg.text }}</b>
              <span v-else :style="seg.color ? { color: seg.color } : undefined">{{ seg.text }}</span>
            </template>
          </p>
          <div class="dview__loot">
            <h4>本次收获</h4>
            <ul v-if="pickedDiary.rewards.length">
              <li v-for="(item, i) in pickedDiary.rewards" :key="lootKey(item, i)" :title="`${item.name || item.id} ×${item.count}`">
                <img
                  v-if="item.image && !failedLoot.has(lootKey(item, i))"
                  :src="item.image"
                  alt=""
                  loading="lazy"
                  @error="markLootFailed(item, i)"
                >
                <span v-else class="dview__loot-mark">{{ (item.name || item.id).slice(0, 1) }}</span>
                <b>{{ item.name || item.id }}</b>
                <small>×{{ item.count }}</small>
              </li>
            </ul>
            <p v-else class="dview__loot-empty">
              这一封没有记录奖励
            </p>
          </div>
          <footer class="dview__foot">
            <button type="button" :disabled="diaryIndex <= 0" @click="stepDiary(-1)">
              上一封
            </button>
            <span>{{ diaryIndex + 1 }} / {{ diaries.length }}</span>
            <button type="button" :disabled="diaryIndex >= diaries.length - 1" @click="stepDiary(1)">
              下一封
            </button>
          </footer>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.memory {
  --chuanshu-sand: #c9a36a;
  --chuanshu-jade: #5f9a86;
  --chuanshu-amber: #cf8b3f;
  --chuanshu-violet: #8a7cb8;
  --chuanshu-crimson: #c1605a;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.memory__tabs {
  display: inline-flex;
  gap: 4px;
  align-self: flex-start;
  padding: 3px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-surface-soft);
}
.memory__tab {
  padding: 5px 16px;
  border: none;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ui-muted);
  background: transparent;
  cursor: pointer;
  transition: color 0.15s ease, background 0.15s ease;
}
.memory__tab:hover {
  color: var(--ui-ink);
}
.memory__tab--on {
  color: var(--chuanshu-accent);
  background: var(--ui-surface-solid);
  box-shadow: 0 1px 3px rgb(0 0 0 / 8%);
}
.memory__body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 16px;
  align-items: start;
}
.memory__body--single {
  grid-template-columns: minmax(0, 1fr);
}
.memory__main,
.memory__side {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.panel {
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
}
.panel__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.panel__head--tight {
  margin-bottom: 10px;
}
.panel__title h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--ui-ink);
}
.panel__title p {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--ui-muted);
}
.panel__stat {
  display: flex;
  align-items: baseline;
  gap: 3px;
  color: var(--ui-muted);
}
.panel__stat b {
  font-size: 19px;
  font-weight: 700;
  color: var(--ui-ink);
}
.panel__stat i {
  font-style: normal;
  font-size: 12px;
}
.panel__stat span,
.panel__count {
  font-size: 12px;
  color: var(--ui-muted);
}
.hint {
  margin: 10px 0 0;
  font-size: 11px;
  color: var(--ui-subtle);
}
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 12px;
  margin-top: 12px;
}
.card {
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
  transition: transform 0.16s ease, box-shadow 0.16s ease;
}
.card:hover {
  transform: translateY(-2px);
  box-shadow: var(--ui-shadow-md);
}
.card__art {
  position: relative;
  aspect-ratio: 16 / 11;
  overflow: hidden;
  background:
    radial-gradient(circle at 26% 22%, color-mix(in srgb, var(--card-tone) 45%, transparent), transparent 62%),
    linear-gradient(150deg, color-mix(in srgb, var(--card-tone) 24%, var(--ui-surface-solid)), var(--ui-surface-soft));
}
.card__art-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.card__watermark {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: 44px;
  font-weight: 700;
  color: color-mix(in srgb, var(--card-tone) 42%, transparent);
  content: '';
}
.card__watermark::after {
  content: var(--card-initial);
  letter-spacing: 2px;
  text-shadow: 0 2px 8px color-mix(in srgb, var(--card-tone) 26%, transparent);
}
.card__stars {
  position: absolute;
  top: 8px;
  right: 9px;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10px;
  letter-spacing: 1px;
  color: #fff;
  background: color-mix(in srgb, var(--card-tone) 82%, #000 6%);
}
.card--owned .card__art {
  filter: none;
}
.card:not(.card--owned) .card__art-img {
  filter: grayscale(1) saturate(0.3) opacity(0.68);
}
.card__meta {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 9px 11px 11px;
}
.card__meta b {
  font-size: 13px;
  color: var(--ui-ink);
}
.card__line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.card__city {
  font-size: 11px;
  color: var(--ui-muted);
}
.card__stars-text {
  font-size: 10px;
  letter-spacing: 1px;
  color: var(--ui-subtle);
}
.card__state {
  font-size: 11px;
  color: var(--ui-subtle);
}
.card--owned .card__state {
  color: var(--ui-primary);
}
.more {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  margin-top: 12px;
  padding: 9px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  font-size: 12px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  cursor: pointer;
}
.more:hover {
  color: var(--ui-ink);
  border-color: var(--ui-border-strong);
}
.more i {
  width: 7px;
  height: 7px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: rotate(45deg) translateY(-2px);
  transition: transform 0.18s ease;
}
.more__arrow--open {
  transform: rotate(-135deg) translateY(-2px);
}
.rewards {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.rewards__row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 6px;
  border-radius: 9px;
}
.rewards__row:hover {
  background: var(--ui-surface-soft);
}
.rewards__icon {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  flex: none;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  font-size: 12px;
  font-weight: 700;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  overflow: hidden;
}
.rewards__icon img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.rewards__text {
  display: flex;
  align-items: baseline;
  gap: 4px;
  flex: 1;
  min-width: 0;
}
.rewards__text b {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ui-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rewards__text small {
  font-size: 11px;
  color: var(--ui-muted);
}
.rewards__need {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 1px;
  flex: none;
}
.rewards__need b {
  font-size: 12px;
  color: var(--ui-ink);
}
.rewards__need small {
  font-size: 10.5px;
  color: var(--ui-subtle);
}
.diary-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 22px 12px 14px;
  border: 1px dashed var(--ui-border-strong);
  border-radius: 11px;
  text-align: center;
}
.diary-empty__mark {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  font-size: 15px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
}
.diary-empty b {
  font-size: 12.5px;
  color: var(--ui-ink);
}
.diary-empty p {
  margin: 0;
  font-size: 11px;
  color: var(--ui-subtle);
}
.empty {
  padding: 28px 12px;
  font-size: 12px;
  color: var(--ui-subtle);
  text-align: center;
}
@media (max-width: 1080px) {
  .memory {
    grid-template-columns: minmax(0, 1fr);
  }
}
.chip {
  display: flex;
  align-items: center;
  gap: 9px;
  margin: 0 0 12px;
  padding: 8px 11px;
  border: 1px dashed color-mix(in srgb, var(--chuanshu-accent) 32%, var(--ui-border));
  border-radius: 10px;
  background: color-mix(in srgb, var(--chuanshu-accent-soft) 40%, transparent);
}
.chip__art {
  width: 34px;
  height: 34px;
  flex: none;
  border-radius: 8px;
  object-fit: contain;
  background: var(--ui-surface-solid);
}
.chip__text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex: 1;
  min-width: 0;
}
.chip__text b {
  font-size: 12px;
  color: var(--ui-ink);
}
.chip__text small {
  font-size: 10.5px;
  color: var(--ui-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chip__count {
  flex: none;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 10.5px;
  color: var(--chuanshu-accent);
  background: var(--ui-surface-solid);
}
.chip__count b {
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}
.collects {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 12px;
  margin-top: 4px;
}
.collect {
  --collect-tone: var(--chuanshu-accent);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 12px 10px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
  transition: transform 0.15s ease, border-color 0.15s ease;
}
.collect:hover {
  transform: translateY(-1px);
  border-color: color-mix(in srgb, var(--collect-tone) 40%, var(--ui-border));
}
.collect__art {
  display: grid;
  place-items: center;
  width: 100%;
  aspect-ratio: 1 / 1;
  border-radius: 10px;
  overflow: hidden;
  background: radial-gradient(circle at 50% 38%,
    color-mix(in srgb, var(--collect-tone) 22%, transparent),
    color-mix(in srgb, var(--collect-tone) 8%, transparent));
}
.collect__art img {
  width: 88%;
  height: 88%;
  object-fit: contain;
}
.collect__mark {
  font-size: 22px;
  font-weight: 700;
  color: color-mix(in srgb, var(--collect-tone) 60%, var(--ui-subtle));
}
.collect__name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ui-ink);
}
.collect__state {
  font-size: 10.5px;
  color: var(--ui-subtle);
}
.collect--owned {
  border-color: color-mix(in srgb, var(--collect-tone) 46%, var(--ui-border));
  background: color-mix(in srgb, var(--collect-tone) 10%, var(--ui-surface-solid));
}
.collect--owned .collect__state {
  color: #2f7a5a;
}
.collect:not(.collect--owned) .collect__art img {
  filter: grayscale(0.85) opacity(0.55);
}
.collect {
  cursor: pointer;
}
.collect:focus-visible {
  outline: 2px solid var(--collect-tone);
  outline-offset: 2px;
}
.collects__hint {
  margin: 10px 0 0;
  font-size: 11px;
  color: var(--ui-subtle);
  text-align: center;
}
/* 藏品详情弹层：Teleport 到 body，取不到页面的 --chuanshu-* 变量，这里直接给 fallback */
.sview {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgb(18 22 20 / 46%);
  backdrop-filter: blur(3px);
  animation: sview-fade 0.16s ease-out;
}
.sview__card {
  --collect-tone: var(--chuanshu-accent, #c96a35);
  position: relative;
  display: flex;
  width: min(600px, 100%);
  max-height: calc(100vh - 40px);
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: 18px;
  background: var(--ui-surface-solid);
  box-shadow: 0 24px 64px rgb(0 0 0 / 26%);
  animation: sview-pop 0.18s ease-out;
}
.sview__close {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 2;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 1px solid var(--ui-border);
  border-radius: 50%;
  font-size: 17px;
  line-height: 1;
  color: var(--ui-muted);
  background: color-mix(in srgb, var(--ui-surface-solid) 82%, transparent);
  cursor: pointer;
}
.sview__close:hover {
  color: var(--ui-ink);
  border-color: var(--ui-border-strong);
}
.sview__art {
  position: relative;
  display: grid;
  place-items: center;
  flex: none;
  width: 210px;
  background:
    radial-gradient(circle at 50% 42%, color-mix(in srgb, var(--collect-tone) 30%, transparent), transparent 68%),
    linear-gradient(160deg, color-mix(in srgb, var(--collect-tone) 14%, var(--ui-surface-soft)), var(--ui-surface-soft));
}
.sview__art img {
  width: 84%;
  height: 84%;
  object-fit: contain;
  filter: drop-shadow(0 10px 18px color-mix(in srgb, var(--collect-tone) 26%, transparent));
}
.sview__star {
  position: absolute;
  bottom: 12px;
  left: 50%;
  transform: translateX(-50%);
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 11px;
  letter-spacing: 2px;
  color: #fff;
  background: color-mix(in srgb, var(--collect-tone) 78%, #000 8%);
}
.sview__body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1;
  min-width: 0;
  padding: 22px 22px 20px;
  overflow-y: auto;
}
.sview__tags {
  display: flex;
  gap: 6px;
}
.sview__tag {
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 10.5px;
  color: color-mix(in srgb, var(--collect-tone) 86%, #000 10%);
  background: color-mix(in srgb, var(--collect-tone) 14%, transparent);
}
.sview__tag--soft {
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
}
.sview__body h3 {
  margin: 2px 0 0;
  font-size: 19px;
  font-weight: 700;
  color: var(--ui-ink);
  letter-spacing: 0.5px;
}
.sview__effect {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  color: color-mix(in srgb, var(--collect-tone) 78%, var(--ui-ink));
}
.sview__desc {
  margin: 2px 0 4px;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--ui-muted);
}
.sview__rows {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 11px;
  background: var(--ui-surface-soft);
}
.sview__rows > div {
  display: flex;
  align-items: baseline;
  gap: 10px;
}
.sview__rows dt {
  flex: none;
  width: 60px;
  font-size: 11px;
  color: var(--ui-subtle);
}
.sview__rows dd {
  margin: 0;
  font-size: 12px;
  color: var(--ui-ink);
}
@keyframes sview-fade {
  from { opacity: 0; }
}
@keyframes sview-pop {
  from { opacity: 0; transform: translateY(8px) scale(0.985); }
}
@media (max-width: 640px) {
  .sview__card {
    flex-direction: column;
  }
  .sview__art {
    width: 100%;
    height: 190px;
  }
}
/* 明信片详情：竖版卡面 + 碎片进度 + 好友持卡 */
.card {
  cursor: pointer;
}
.card:focus-visible {
  outline: 2px solid var(--card-tone);
  outline-offset: 2px;
}
.chip__cost {
  color: var(--chuanshu-accent);
}
.sview__card--card .sview__art {
  width: 232px;
  aspect-ratio: 3 / 4;
  height: auto;
  /* 不要被 flex 拉伸：明信片按 3:4 贴左侧，右侧内容自己滚动 */
  align-self: flex-start;
}
.sview__art--card img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  filter: none;
}
.sview__art--card.is-locked img {
  filter: grayscale(1) saturate(0.32) opacity(0.46);
}
.sview__locked {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 0 20px;
  font-size: 12px;
  line-height: 1.6;
  text-align: center;
  color: #8a7a5c;
  text-shadow: 0 1px 2px rgb(255 255 255 / 55%);
}
.frag {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: 2px;
}
.frag__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--ui-muted);
}
.frag__head b {
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--ui-ink);
}
.frag__head i {
  font-style: normal;
  font-size: 11px;
  color: var(--ui-subtle);
}
.frag__bar {
  height: 6px;
  border-radius: 999px;
  overflow: hidden;
  background: var(--ui-surface-soft);
}
.frag__bar i {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #c9a36a, #cf8b3f);
  transition: width 0.3s ease;
}
.frag__bar .frag__fill--ok {
  background: linear-gradient(90deg, #6aa05a, #3f7d46);
}
.acts {
  display: flex;
  gap: 8px;
  margin-top: 2px;
}
.act {
  flex: 1;
  padding: 9px 10px;
  border: 1px solid transparent;
  border-radius: 10px;
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: filter 0.15s ease;
}
.act--main {
  color: #fff;
  background: linear-gradient(135deg, #4e9b5f, #3c7d4b);
}
.act--main:hover:not(:disabled) {
  filter: brightness(1.06);
}
.act--main:disabled {
  color: var(--ui-subtle);
  background: var(--ui-surface-soft);
  border-color: var(--ui-border);
  cursor: not-allowed;
}
.act--ghost {
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  border-color: var(--ui-border);
}
.act--ghost:disabled {
  opacity: 0.62;
  cursor: not-allowed;
}
.act--locked { display: grid; place-items: center; text-align: center; cursor: not-allowed; }
.holders {
  margin-top: 2px;
  padding: 9px 11px;
  border: 1px solid var(--ui-border);
  border-radius: 11px;
  background: var(--ui-surface-soft);
}
.holders__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-size: 11px;
  color: var(--ui-subtle);
  gap: 8px;
}
.holders__head > span { margin-right: auto; }
.gift-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 0;
  border-top: 1px dashed color-mix(in srgb, #c9a36a 42%, var(--ui-border));
}
.gift-row__stamp {
  display: grid;
  place-items: center;
  width: 34px;
  height: 40px;
  flex: none;
  border: 1px solid #d8bd8a;
  border-radius: 7px 7px 9px 9px;
  color: #8b5c2f;
  background: linear-gradient(150deg, #fff7df, #ecd6a6);
  box-shadow: inset 0 0 0 3px rgb(255 255 255 / 44%);
}
.gift-row__info { display: grid; gap: 3px; flex: 1; min-width: 0; }
.gift-row__info b,
.gift-row__info small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gift-row__info b { font-size: 12px; color: var(--ui-ink); }
.gift-row__info small { font-size: 10.5px; color: var(--ui-muted); }
.holders__retry,
.holders__ask {
  flex: none;
  padding: 5px 10px;
  border: 1px solid #d5bd8d;
  border-radius: 999px;
  color: #76512d;
  background: linear-gradient(180deg, #fff8df, #f3dfb2);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.holders__retry:disabled,
.holders__ask:disabled {
  opacity: .5;
  cursor: not-allowed;
}
.holders__retry:focus-visible,
.holders__ask:focus-visible { outline: 2px solid #9a6b32; outline-offset: 2px; }
.holders__head b {
  font-size: 11.5px;
  color: var(--ui-ink);
}
.holders__list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin: 7px 0 0;
  padding: 0;
  list-style: none;
}
.holders__row {
  display: flex;
  align-items: center;
  gap: 7px;
  padding-block: 4px;
}
.holders__avatar {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  flex: none;
  border-radius: 50%;
  font-size: 10px;
  font-weight: 600;
  color: #fff;
}
.holders__name {
  flex: 1;
  min-width: 0;
  font-size: 11.5px;
  color: var(--ui-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.holders__count {
  font-size: 11px;
  color: var(--ui-muted);
}
.holders__empty {
  margin: 7px 0 0;
  font-size: 11px;
  color: var(--ui-subtle);
}
.sview__quota {
  margin: 2px 0 0;
  font-size: 10.5px;
  color: var(--ui-subtle);
}
@media (max-width: 640px) {
  .memory__body { grid-template-columns: minmax(0, 1fr); }
  .cards { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .panel { padding: 12px; }
  .card__meta b { overflow-wrap: anywhere; }
  .sview { padding: 12px; }
  .sview__card { max-height: calc(100dvh - 24px); }
  .sview__body { min-height: 0; padding: 16px; }
  .sview__card--card .sview__art {
    width: 100%;
    aspect-ratio: 16 / 10;
    max-height: 180px;
  }
}

/* 独立日记页：宽屏排成两列，窄屏回到单列 */
.memory__diary .diary-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
}
@media (max-width: 640px) {
  .memory__diary .diary-list {
    grid-template-columns: minmax(0, 1fr);
  }
}

/* ── 游历日记列表 ───────────────────────────────────────── */
.diary-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.diary {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 9px 11px;
  border: 1px solid color-mix(in srgb, #d8b98a 34%, transparent);
  border-radius: 12px;
  background: linear-gradient(180deg, #fffdf7, #fdf6e7);
  text-align: left;
  cursor: pointer;
  transition: transform 0.16s ease, box-shadow 0.16s ease, border-color 0.16s ease;
}
.diary:hover {
  transform: translateY(-1px);
  border-color: color-mix(in srgb, #b5854a 52%, transparent);
  box-shadow: 0 6px 16px rgb(120 90 45 / 14%);
}
/* 紫色信封：游戏里日记条目的图标 */
.diary__icon {
  position: relative;
  display: block;
  width: 34px;
  height: 34px;
  flex: none;
  border-radius: 9px;
  background: linear-gradient(155deg, #a48ddb, #7f68bd);
  box-shadow: inset 0 -2px 0 rgb(0 0 0 / 12%);
  overflow: hidden;
}
.diary__flap {
  position: absolute;
  left: 50%;
  top: 46%;
  width: 15px;
  height: 15px;
  border-left: 2px solid rgb(255 255 255 / 88%);
  border-bottom: 2px solid rgb(255 255 255 / 88%);
  transform: translate(-50%, -50%) rotate(-45deg);
}
.diary__body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1;
}
.diary__title {
  font-size: 12.5px;
  font-weight: 600;
  color: #4a3b2a;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.diary__meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 10.5px;
  color: #9b8a72;
}
.diary__tag {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 9.5px;
  font-style: normal;
  color: #6f57ad;
  background: color-mix(in srgb, #8b74c9 16%, transparent);
}
.diary__stamp {
  flex: none;
  padding: 3px 7px;
  border: 1px solid color-mix(in srgb, #c08a52 46%, transparent);
  border-radius: 50%;
  font-size: 8.5px;
  line-height: 1.1;
  color: color-mix(in srgb, #b07b42 82%, transparent);
  transform: rotate(-9deg);
}

/* ── 游历日记详情（Teleport 到 body，用固定色） ───────────── */
.dview {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  padding: 18px;
  background: rgb(28 20 12 / 56%);
  backdrop-filter: blur(3px);
}
.dview__card {
  position: relative;
  width: min(430px, 100%);
  max-height: 88vh;
  overflow-y: auto;
  padding: 18px 20px 16px;
  border: 1px solid #e6d5b6;
  border-radius: 18px;
  background:
    radial-gradient(circle at 100% 0%, rgb(255 244 214 / 90%), transparent 46%),
    linear-gradient(180deg, #fffdf6, #fbf2df);
  box-shadow: 0 22px 60px rgb(40 26 10 / 34%);
}
/* 官方场景插画：铺满卡片顶部，底部用纸色渐变收口 */
.dview__art {
  position: relative;
  height: 126px;
  margin: -18px -20px 12px;
  overflow: hidden;
  background: #f3dfba;
}
.dview__art img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 58%;
}
.dview__art::after {
  content: '';
  position: absolute;
  inset: auto 0 0;
  height: 28px;
  background: linear-gradient(180deg, transparent, #fffdf6);
}
.dview__close {
  position: absolute;
  z-index: 2;
  top: 10px;
  right: 10px;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 50%;
  font-size: 16px;
  line-height: 1;
  color: #fff;
  background: #c0653f;
  cursor: pointer;
}
.dview__head {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding-bottom: 10px;
  border-bottom: 1px dashed #e3cfae;
}
.dview__head h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 1px;
  color: #7a5230;
}
.dview__paw {
  position: relative;
  width: 11px;
  height: 9px;
  border-radius: 50% 50% 46% 46%;
  background: #c8a06a;
}
.dview__paw::before,
.dview__paw::after {
  content: '';
  position: absolute;
  top: -5px;
  width: 4px;
  height: 5px;
  border-radius: 50%;
  background: #c8a06a;
}
.dview__paw::before {
  left: 0;
}
.dview__paw::after {
  right: 0;
}
.dview__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 10px;
  font-size: 10.5px;
  color: #9b8464;
}
.dview__tag {
  padding: 1px 7px;
  border-radius: 999px;
  font-style: normal;
  color: #6f57ad;
  background: color-mix(in srgb, #8b74c9 16%, transparent);
}
.dview__text {
  margin: 10px 0 0;
  font-size: 12.5px;
  line-height: 1.9;
  color: #5b4a33;
  white-space: pre-wrap;
}
.dview__loot {
  margin-top: 14px;
  padding-top: 11px;
  border-top: 1px dashed #e3cfae;
}
.dview__loot h4 {
  margin: 0 0 8px;
  font-size: 11.5px;
  font-weight: 700;
  color: #7a5230;
}
.dview__loot ul {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
  gap: 7px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.dview__loot li {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 5px 7px;
  border-radius: 9px;
  background: #fff8e9;
  border: 1px solid #eddfc4;
}
.dview__loot img,
.dview__loot-mark {
  width: 24px;
  height: 24px;
  flex: none;
  border-radius: 6px;
  object-fit: contain;
  background: #f2e6cf;
}
/* 没有图标文件的道具用首字文字牌兜底，不出现裂图 */
.dview__loot-mark {
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 700;
  color: #8a6a43;
}
.dview__loot b {
  flex: 1;
  min-width: 0;
  font-size: 10.5px;
  font-weight: 600;
  color: #5b4a33;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dview__loot small {
  flex: none;
  font-size: 10px;
  color: #a08a6b;
}
.dview__loot-empty {
  margin: 0;
  font-size: 11px;
  color: #b39a76;
}
.dview__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px dashed #e3cfae;
}
.dview__foot button {
  padding: 6px 16px;
  border: 1px solid #dcc6a2;
  border-radius: 999px;
  font-size: 11.5px;
  color: #7a5230;
  background: linear-gradient(180deg, #fffaf0, #f4e7cd);
  cursor: pointer;
}
.dview__foot button:disabled {
  color: #c3b39a;
  background: #f6efe1;
  cursor: not-allowed;
}
.dview__foot span {
  font-size: 10.5px;
  color: #a08a6b;
}
.book-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 12px 0;
}
.book-filters button,
.friend-search,
.book-claim {
  padding: 8px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-bg-soft);
  color: var(--ui-ink);
  font-size: 12px;
}
.book-filters button { cursor: pointer; }
.friend-search, .book-claim {
  width: 100%;
  box-sizing: border-box;
  margin-bottom: 10px;
}
.book-claim:enabled,
.book-filters button[aria-pressed="true"] {
  background: #206858;
  color: white;
  cursor: pointer;
  font-weight: 700;
}
.book-claim:disabled { color: var(--ui-muted); }
.rewards__need small[data-state="claimable"] { color: var(--chuanshu-accent); font-weight: 750; }
.rewards__row:has([data-state="claimable"]) { background: color-mix(in srgb, var(--chuanshu-jade) 12%, transparent); }
.request-row { flex-wrap: wrap; }
.request-row .gift-row__info { min-width: 130px; }
.request-row .gift-row__info small { white-space: normal; }
@media (max-width: 640px) {
  .memory__side:has(.book-claim:enabled) { order: -1; }
  .holders__ask, .holders__retry { min-height: 34px; }
}
.card__new {
  margin-right: 4px;
  padding: 1px 4px;
  border-radius: 5px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: 11px;
}
</style>
