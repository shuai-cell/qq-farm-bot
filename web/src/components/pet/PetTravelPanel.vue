<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue'
import { ChuanshuMapTab, ChuanshuMemoryTab, ChuanshuTripTab } from '@/components/activity/gameplays/chuanshu'
import { useAccountStore } from '@/stores/account'
import { useStatusStore } from '@/stores/status'
import { useTravelStore } from '@/stores/travel'

/**
 * 「个人 → 宠物旅行」面板：宠物旅行是长期玩法，故从活动页独立出来常驻。
 * 五个页签涵盖出游、同游、日记、地图和纪念；战令通过独立入口跳转活动中心。
 */

type TravelTab = 'trip' | 'map' | 'memory' | 'coop' | 'diary'

const props = withDefaults(defineProps<{ active?: boolean, memoryOnly?: boolean }>(), { active: true, memoryOnly: false })
const emit = defineEmits<{ openPass: [] }>()
const accountStore = useAccountStore()
const travelStore = useTravelStore()
const statusStore = useStatusStore()
const { currentAccountId } = storeToRefs(accountStore)
const { activity, loading, error, pending } = storeToRefs(travelStore)

/** 接受邀请后待出发的同游伙伴：服务端没有独立的「接受」接口，出发时把 uid + 邀请码一起带上即可。 */
const companion = ref<{ uid: string, inviteCode: string, nickname: string } | null>(null)

const TravelAutomationPlugin = defineAsyncComponent(() => import('@/components/plugins/TravelAutomationPlugin.vue'))
const pluginOpen = ref(false)
const pluginTime = ref(0)
// 与插件中心复用同一弹窗，使用本次游历快照的服务端时钟。
let clockOffset = 0
watch(() => activity.value?.serverTime, (serverTime) => {
  clockOffset = serverTime ? serverTime * 1000 - Date.now() : 0
}, { immediate: true })
watch(pluginOpen, (open, _, onCleanup) => {
  if (!open)
    return
  const update = () => {
    pluginTime.value = Math.floor((Date.now() + clockOffset) / 1000)
  }
  update()
  const timer = setInterval(update, 1000)
  onCleanup(() => clearInterval(timer))
}, { flush: 'sync' })

const TABS: Array<{ key: TravelTab, label: string, short: string, icon: string }> = [
  { key: 'trip', label: '出游', short: '出游', icon: 'i-fa-solid-paw' },
  { key: 'coop', label: '好友同游', short: '同游', icon: 'i-carbon-user-multiple' },
  { key: 'diary', label: '游历日记', short: '日记', icon: 'i-carbon-notebook' },
  { key: 'map', label: '游历地图', short: '地图', icon: 'i-carbon-map' },
  { key: 'memory', label: '旅行纪念', short: '纪念', icon: 'i-carbon-image' },
]

const memoryAttention = computed(() => {
  const data = activity.value
  return data?.active && (data.collection.rewards.some(reward => reward.state === 'claimable')
    || data.cardInbox?.requests?.length || data.cardInbox?.gifts.some(gift => !gift.claimSubmitted)
    || data.collection.cards.some(card => card.isNew))
})
const tabDetails = computed(() => {
  const data = activity.value
  if (!data?.active)
    return { trip: '准备行囊', coop: '邀请好友', diary: '行程记录', map: '探索城市', memory: '卡册与藏品' }
  const mail = data.letters.filter(letter => letter.state === 1).length
  const running = data.dogs.some(dog => dog.busy)
  const rewardCount = data.collection.rewards.filter(reward => reward.state === 'claimable').length
  const inboxCount = (data.cardInbox?.gifts.length ?? 0) + (data.cardInbox?.requests?.length ?? 0)
  return {
    trip: !running && data.settlePending ? '结算待领' : mail ? `${mail} 封信待领` : running ? '旅行中' : '准备行囊',
    coop: data.redDots.invitation ? '有新邀请' : data.invites.companionCount ? `${data.invites.companionCount} 位同行` : '邀请好友',
    diary: data.redDots.diaries.length ? `${data.redDots.diaries.length} 篇未读` : `共 ${data.diaries.length} 篇`,
    map: `发现 ${data.cities.filter(city => city.discovered).length}/${data.cities.length}`,
    memory: rewardCount ? `${rewardCount} 档待领` : inboxCount ? `${inboxCount} 条收件` : data.cardBookAvailable ? `卡册 ${data.collection.owned}/${data.collection.total}` : '卡册与藏品',
  }
})

const selectedTab = ref<TravelTab>('trip')
const activeTab = computed<TravelTab>(() => props.memoryOnly ? 'memory' : selectedTab.value)
const reminders = computed(() => {
  const dots = activity.value?.redDots
  return {
    trip: dots?.ids.includes('101'),
    map: !!dots?.cities.length,
    diary: !!dots?.diaries.length,
    coop: dots?.invitation,
    memory: !!memoryAttention.value,
  }
})

function accountId() {
  return String(currentAccountId.value || '')
}

/** 旅行中「自己」的那张头像：账号资料里的头像与昵称 */
const selfAvatar = computed(() => String(accountStore.currentAccount?.avatar || ''))
const selfName = computed(() => String(accountStore.currentAccount?.nick || accountStore.currentAccount?.name || '我'))

const pendingMap = computed<Record<string, boolean>>(() => pending.value ?? {})
const syncNeeded = ref(false)

async function refresh() {
  const id = accountId()
  if (!props.active || document.hidden || !id || loading.value || Object.values(pending.value).some(Boolean))
    return
  syncNeeded.value = false
  await travelStore.load(id, true)
}

let refreshTimer: ReturnType<typeof setInterval> | undefined
function onVisibilityChange() {
  if (document.hidden) {
    stopPolling()
    travelStore.cancelLoad()
  }
  else if (props.active) {
    startPolling()
    void refresh()
  }
}

function startPolling() {
  if (refreshTimer || document.hidden || !props.active)
    return
  refreshTimer = setInterval(() => {
    if (props.active && document.visibilityState === 'visible' && activity.value?.active && !loading.value)
      void refresh()
  }, 45_000)
}

function stopPolling() {
  if (!refreshTimer)
    return
  clearInterval(refreshTimer)
  refreshTimer = undefined
}

onMounted(() => {
  document.addEventListener('visibilitychange', onVisibilityChange)
  if (props.active)
    startPolling()
})

onUnmounted(() => {
  stopPolling()
  travelStore.cancelLoad()
  document.removeEventListener('visibilitychange', onVisibilityChange)
})

watch(() => props.active, (active, wasActive) => {
  if (active) {
    startPolling()
    if (!wasActive)
      void refresh()
  }
  else {
    stopPolling()
    travelStore.cancelLoad()
  }
})

watch(currentAccountId, () => {
  companion.value = null
  selectedTab.value = 'trip'
  travelStore.selectAccount(accountId())
  syncNeeded.value = false
  void refresh()
}, { immediate: true, flush: 'sync' })

watch(() => statusStore.travelUpdate, (update) => {
  if (update?.accountId === accountId()) {
    syncNeeded.value = true
    void refresh()
  }
})
watch([loading, pending], () => {
  if (syncNeeded.value)
    void refresh()
}, { deep: true })

function place(input: { foodId: string, foodCount?: number, toyId: string, dogId: string, companionUid?: string, inviteCode?: string }) {
  const id = accountId()
  travelStore.place(id, input).then((result) => {
    if (result && accountId() === id)
      companion.value = null
  })
}
/**
 * 出发前还有狗在看家：先收回再出发。
 * 守护与旅行互斥，服务端会直接拒绝带着守护狗出发，所以顺序必须是 WithdrawDog → PlaceItem。
 */
async function recallAndPlace(input: { foodId: string, foodCount?: number, toyId: string, dogId: string, companionUid?: string, inviteCode?: string }) {
  const id = accountId()
  if (activity.value?.guardDogId === input.dogId) {
    // mutate 失败返回 null（并已弹失败 toast），收回没成功就别继续出发
    const withdrawn = await travelStore.withdrawGuardDog(id)
    if (!withdrawn || id !== accountId() || withdrawn.dogId !== input.dogId)
      return
  }
  place(input)
}
/** 行囊食物购买：缺货卡片点开弹层，确认后按 goods_id + 份数发 BuyGoods。 */
function buyFood(input: { goodsId: string, count: number }) {
  travelStore.buyFood(accountId(), input)
}
/** 领取宠物寄回的信件奖励（ClaimLetter），成功后 store 会刷新。 */
function claimLetter() {
  travelStore.claimLetter(accountId())
}
/** 归家后的游历结算（ClaimSettle）：点领取把本次旅行奖励与游历经验入账。 */
function claimSettle() {
  travelStore.claimSettle(accountId())
}
/** 启用看护：另一只狗在旅行中也能启用空闲的这只（守护与旅行只对同一只狗互斥）。 */
function deployDog(dogId: string) {
  if (!dogId)
    return
  travelStore.deployGuardDog(accountId(), dogId)
}
/** 收回守护中的宠物犬，收回后同一只狗才能出门旅行。 */
function withdrawDog() {
  travelStore.withdrawGuardDog(accountId())
}
/** 明信片：用卡牌碎片解锁 / 查好友持卡（CardBookService） */
const cardActionsEnabled = computed(() => props.active && !!accountId() && !!activity.value?.active && !loading.value && !error.value)
function giftCard(cardId: string, uid: string) {
  if (cardActionsEnabled.value && !document.hidden)
    void travelStore.giftCard(accountId(), cardId, uid)
}
function respondCard(giftId: string, accept: boolean) {
  if (cardActionsEnabled.value && !document.hidden)
    void travelStore.respondCard(accountId(), giftId, accept)
}
function claimCardRewards() {
  if (cardActionsEnabled.value && !document.hidden)
    void travelStore.claimCardRewards(accountId())
}
function unlockCard(cardId: string) {
  if (!cardId || !cardActionsEnabled.value || document.hidden)
    return
  travelStore.unlockCard(accountId(), cardId)
}
function loadCardHolders(cardId: string) {
  if (!cardId)
    return
  travelStore.loadCardHolders(accountId(), cardId)
}
function askCard(cardId: string, uid: string) {
  if (cardActionsEnabled.value && !document.hidden)
    void travelStore.askCard(accountId(), cardId, uid)
}
function claimCardGift(giftId: string) {
  if (cardActionsEnabled.value && !document.hidden)
    void travelStore.claimCardGift(accountId(), giftId)
}
function joinPartner(partner: { uid: string, inviteCode: string, nickname: string }) {
  companion.value = partner
  selectedTab.value = 'trip'
}
function unjoinPartner() {
  companion.value = null
}
function invite(uid: string) {
  travelStore.sendInvite(accountId(), uid)
}
function claimInitial() {
  travelStore.claimInitial(accountId())
}
</script>

<template>
  <div class="pet-travel">
    <header v-if="!memoryOnly" class="pet-travel__head">
      <div class="pet-travel__heading">
        <h2>宠物旅行</h2>
        <span v-if="activity" class="pet-travel__activity-state" :class="{ 'is-active': activity.active }">{{ activity.active ? '活动进行中' : '活动已结束' }}</span>
      </div>
      <div class="pet-travel__actions">
        <button type="button" class="pet-travel__plugin" :disabled="!activity?.active || !currentAccountId" @click="pluginOpen = true">
          <span class="i-carbon-settings-adjust" aria-hidden="true" />游历自动化
        </button>
        <button type="button" class="pet-travel__pass" @click="emit('openPass')">
          川蜀纪行 ↗
        </button>
        <button type="button" class="pet-travel__refresh" :disabled="loading || !currentAccountId || Object.values(pending).some(Boolean)" @click="refresh">
          {{ loading ? '刷新中…' : '刷新' }}
        </button>
      </div>
    </header>
    <TravelAutomationPlugin v-if="!memoryOnly && pluginOpen" :now-sec="pluginTime" @close="pluginOpen = false" />
    <nav v-if="!memoryOnly" class="pet-travel__tabs" aria-label="旅行功能">
      <button
        v-for="tab in TABS"
        :key="tab.key"
        type="button"
        class="pet-travel__tab"
        :class="{ 'pet-travel__tab--on': activeTab === tab.key }"
        :aria-pressed="activeTab === tab.key"
        :aria-label="`${tab.label}，${tabDetails[tab.key]}${reminders[tab.key] ? '，有新内容' : ''}`"
        @click="selectedTab = tab.key"
      >
        <span :class="tab.icon" class="pet-travel__icon" aria-hidden="true" />
        <span class="pet-travel__long">{{ tab.label }}</span>
        <span class="pet-travel__short">{{ tab.short }}</span>
        <small>{{ tabDetails[tab.key] }}</small>
        <span v-if="reminders[tab.key]" class="pet-travel__dot" aria-label="有新内容" />
      </button>
    </nav>

    <div v-if="!currentAccountId" class="pet-travel__state">
      请先选择账号
    </div>
    <div v-else-if="loading && !activity" class="pet-travel__state">
      正在读取旅行状态…
    </div>
    <div v-else-if="error && !activity" class="pet-travel__state pet-travel__state--error">
      <span>{{ error }}</span>
      <button type="button" @click="refresh">
        重试
      </button>
    </div>

    <div v-else class="pet-travel__body">
      <button
        v-if="activeTab !== 'memory' && activity?.active && reminders[activeTab]" type="button" class="pet-travel__refresh"
        :disabled="loading || pending.reminders" @click="travelStore.clearReminders(accountId(), activeTab)"
      >
        {{ pending.reminders ? '处理中…' : '清除此页提醒' }}
      </button>
      <p v-if="error" role="alert">
        刷新失败，显示上次结果：{{ error }}
      </p>
      <ul v-if="activity?.warnings?.length" class="pet-travel__warnings" aria-live="polite">
        <li v-for="(warning, index) in activity.warnings" :key="`${index}-${warning}`">
          {{ warning }}
        </li>
      </ul>
      <ChuanshuTripTab
        v-if="activeTab === 'trip' || activeTab === 'coop'"
        :section="activeTab === 'coop' ? 'coop' : 'main'"
        :activity="activity"
        :pending="pendingMap"
        :companion="companion"
        :self-avatar="selfAvatar"
        :self-name="selfName"
        :letter-log="travelStore.letterLog"
        @place="place"
        @recall-place="recallAndPlace"
        @invite="invite"
        @join="joinPartner"
        @unjoin="unjoinPartner"
        @initial="claimInitial"
        @withdraw-dog="withdrawDog"
        @deploy-dog="deployDog"
        @claim-letter="claimLetter"
        @claim-settle="claimSettle"
        @buy-food="buyFood"
      />
      <ChuanshuMapTab v-else-if="activeTab === 'map'" :activity="activity" />
      <ChuanshuMemoryTab
        v-else-if="activeTab === 'memory' || activeTab === 'diary'"
        :key="accountId()"
        :section="activeTab === 'diary' ? 'diary' : 'memory'"
        :activity="activity"
        :card-holders="travelStore.cardHolders"
        :holder-errors="travelStore.cardHolderErrors"
        :disabled="!cardActionsEnabled"
        :card-inbox="activity?.cardInbox"
        :pending="pendingMap"
        @unlock-card="unlockCard"
        @load-holders="loadCardHolders"
        @ask-card="askCard"
        @gift-card="giftCard"
        @respond-card="respondCard"
        @claim-rewards="claimCardRewards"
        @clear-new="travelStore.clearNewCards(accountId())"
        @claim-gift="claimCardGift"
      />
    </div>
  </div>
</template>

<style scoped>
.pet-travel__dot {
  position: absolute;
  top: 7px;
  right: 7px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #e85c49;
  vertical-align: top;
}
.pet-travel {
  container: pet-travel / inline-size;
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 12px;
  color: var(--ui-ink);
}
.pet-travel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.pet-travel__heading,
.pet-travel__actions {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.pet-travel__heading h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--ui-ink);
}
.pet-travel__activity-state {
  padding: 4px 8px;
  border-radius: 999px;
  color: var(--ui-muted);
  background: var(--ui-bg-soft);
  font-size: 11px;
  white-space: nowrap;
}
.pet-travel__activity-state.is-active {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}
.pet-travel__head,
.pet-travel__actions {
  flex-wrap: wrap;
}
.pet-travel__plugin,
.pet-travel__pass,
.pet-travel__refresh {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 36px;
  padding: 7px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-solid);
  color: var(--ui-ink);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}
.pet-travel__pass {
  color: var(--ui-primary);
}
.pet-travel__plugin {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  border-color: transparent;
  font-weight: 600;
}
.pet-travel__actions button:enabled:hover {
  border-color: var(--ui-primary);
}
.pet-travel__plugin:disabled,
.pet-travel__refresh:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.pet-travel__body > .pet-travel__refresh {
  align-self: flex-end;
}
.pet-travel__warnings {
  margin: 0;
  padding: 9px 14px 9px 28px;
  border: 1px solid color-mix(in srgb, #d88732 28%, var(--ui-border));
  border-radius: 10px;
  background: color-mix(in srgb, #f5b54a 10%, var(--ui-surface));
  color: var(--ui-muted);
  font-size: 12px;
}
.pet-travel__tabs {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 6px;
  padding: 5px;
  border: 1px solid var(--ui-border);
  border-radius: 16px;
  background: var(--ui-surface);
}
.pet-travel__tab {
  position: relative;
  display: grid;
  grid-template-columns: auto auto;
  justify-content: center;
  align-items: center;
  gap: 2px 9px;
  padding: 10px 4px;
  border-radius: 11px;
  border: 1px solid transparent;
  font-size: 14px;
  font-weight: 600;
  text-align: left;
  color: var(--ui-ink);
  background: transparent;
  cursor: pointer;
  white-space: nowrap;
}
.pet-travel__icon {
  grid-row: span 2;
  font-size: 21px;
}
.pet-travel__short {
  display: none;
}
.pet-travel__tab small {
  font-size: 12px;
  font-weight: 400;
  color: var(--ui-muted);
}
.pet-travel__tab:hover,
.pet-travel__tab--on {
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
}
.pet-travel__tab--on {
  border-color: color-mix(in srgb, var(--ui-primary) 40%, transparent);
  font-weight: 700;
}
.pet-travel__tab:focus-visible,
.pet-travel__actions button:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 1px;
}
@container pet-travel (max-width: 670px) {
  .pet-travel__tab {
    grid-template-columns: minmax(0, 1fr);
    justify-items: center;
    text-align: center;
    font-size: 13px;
    padding: 8px 0;
  }
  .pet-travel__icon {
    grid-row: auto;
    font-size: 18px;
  }
  .pet-travel__tabs {
    gap: 2px;
    padding: 3px;
  }
}
@container pet-travel (max-width: 460px) {
  .pet-travel__actions {
    width: 100%;
    gap: 6px;
  }
  .pet-travel__actions button {
    flex: 1 1 auto;
    padding-inline: 6px;
  }
  .pet-travel__long,
  .pet-travel__tab small {
    display: none;
  }
  .pet-travel__short {
    display: block;
  }
  .pet-travel__dot {
    top: 4px;
    right: 4px;
  }
}
.pet-travel__state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 48px 16px;
  font-size: 12.5px;
  color: var(--ui-muted);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
}
.pet-travel__state--error {
  color: var(--ui-danger);
}
.pet-travel__state button {
  padding: 5px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
  cursor: pointer;
}
.pet-travel__body {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 12px;
}
</style>
