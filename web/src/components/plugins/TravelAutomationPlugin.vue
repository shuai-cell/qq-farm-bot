<script setup lang="ts">
import type { TravelPluginTab } from './useTravelPlugin'
import { NButton } from 'naive-ui/es/button'
import { NInputNumber } from 'naive-ui/es/input-number'
import { NModal } from 'naive-ui/es/modal'
import { NSelect } from 'naive-ui/es/select'
import { NSwitch } from 'naive-ui/es/switch'
import { computed, ref, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { useUnsavedEditGuard } from '@/composables/useUnsavedEditGuard'
import { useAccountStore } from '@/stores/account'
import { isTravelUid, TRAVEL_ACTIVITY_BEGIN_SEC, TRAVEL_ACTIVITY_END_SEC } from '@/utils/travel-activity-window'
import TravelOption from './TravelOption.vue'
import { useTravelPlugin } from './useTravelPlugin'

const props = defineProps<{ nowSec: number }>()
const emit = defineEmits<{ close: [] }>()
const accounts = useAccountStore()
const options = computed(() => accounts.accounts.map(item => ({
  label: `${item.name || item.nick || item.id}（${item.running ? '运行中' : '未运行'}）`,
  value: String(item.id),
})))
const {
  accountId,
  tab,
  draft,
  saved,
  active,
  running,
  loading,
  saving,
  dirty,
  editable,
  now,
  loadError,
  feedback,
  warning,
  tripError,
  logsError,
  snapshot,
  logs,
  refreshing,
  refresh,
  load,
  save,
  revert,
  sync,
} = useTravelPlugin(String(accounts.currentAccountId || ''), () => props.nowSec, id => accounts.accounts.some(a => String(a.id) === id && a.running))
const tabs: { label: string, value: TravelPluginTab }[] = [
  { label: '插件配置', value: 'config' },
  { label: '运行规则', value: 'rules' },
  { label: '状态与日志', value: 'status' },
  { label: '说明', value: 'help' },
]
const strategies = [
  { label: '品质优先，同品质智能轮换（推荐）', value: 'smart' },
  { label: '旅行速度优先', value: 'speed' },
  { label: '只派空闲宠物，保留看护', value: 'idle' },
]
const joinModes = [
  { label: '关闭自动接邀', value: 'off' },
  { label: '优先加入所有有效邀请（推荐）', value: 'faster' },
  { label: '仅接受指定名单内好友邀请', value: 'selected' },
]
const inviteModes = [{ label: '关闭自动邀请', value: 'off' }, { label: '邀请指定好友，窗口内持续补邀', value: 'selected' }]
const targetGroups = [
  { key: 'travel_auto_invite_account_uids', label: '同系统优先账号', button: '添加账号' },
  { key: 'travel_auto_invite_friend_uids', label: '其他同游好友', button: '添加好友' },
] as const
// state=6 会长期出现在未开启同游活动的低等级好友上，不可当作“已同行”。
const stateNames: Record<number, string> = { 1: '可邀请', 2: '等待响应', 3: '旅行中', 4: '疲劳中', 6: '不可邀请' }
const friendOptions = computed(() => (snapshot.value?.invites?.sent || []).filter(item => isTravelUid(item.uid)).map(item => ({
  value: item.uid,
  label: `${item.nickname || '好友'} · ${item.uid} · ${stateNames[item.state] || '暂不可邀'}`,
})))
// 账号表没有旅行 UID。只提示同平台、同昵称的候选，最终始终按用户确认的旅行 UID 保存。
const priorityOptions = computed(() => {
  const owner = accounts.accounts.find(row => String(row.id) === accountId.value)
  const others = accounts.accounts.filter(row => String(row.id) !== accountId.value && row.platform === owner?.platform && row.nick)
  const suggested = (snapshot.value?.invites?.sent || []).flatMap((row) => {
    if (!row.nickname || !isTravelUid(row.uid))
      return []
    const matches = others.filter(item => item.nick === row.nickname)
    if (matches.length !== 1)
      return []
    return [{ label: `${matches[0]?.name || row.nickname}（同昵称，请核对） · ${row.uid}`, value: row.uid }]
  })
  return [...suggested, ...friendOptions.value.filter(row => !suggested.some(item => item.value === row.value))]
})
const selectedCount = computed(() => draft.value.travel_auto_invite_account_uids.length + draft.value.travel_auto_invite_friend_uids.length)
const needsTargets = computed(() => draft.value.travel_auto_invite || draft.value.travel_auto_wait_friend || (draft.value.travel_auto_start_trip && draft.value.travel_auto_join_mode === 'selected'))
const canTravel = computed(() => editable.value && draft.value.travel_auto_start_trip)
const cardOptions = computed(() => {
  const list = [{ value: '', label: '关闭' }]
  if (snapshot.value?.cardBookAvailable && snapshot.value?.bagAvailable && !tripError.value) {
    for (const card of snapshot.value.collection?.cards || []) {
      if (card.canExchange && !card.owned && card.cost > 0)
        list.push({ value: String(card.id), label: `${card.name} · ${card.cost} 碎片` })
    }
  }
  const id = draft.value.travel_auto_unlock_card_id
  if (id && !list.some(item => item.value === id)) {
    const known = snapshot.value?.collection?.cards.find(item => item.id === id)
    list.push({ value: id, label: `${known?.name || id} · ${known?.owned ? '已收录' : '待核对'}` })
  }
  return list
})
const syncOpen = ref(false)
const syncTargets = ref<string[]>([])
const syncOptions = computed(() => options.value.filter(item => item.value !== accountId.value))
const syncFailed = ref<string[]>([])
const targetError = ref('')
const openTarget = ref('')
watch([tab, accountId, syncOpen], () => {
  openTarget.value = ''
  targetError.value = ''
})
const dateTime = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
const format = (sec: number) => dateTime.format(sec * 1000)
const period = `${format(TRAVEL_ACTIVITY_BEGIN_SEC)} – ${format(TRAVEL_ACTIVITY_END_SEC)}`
const windowLabel = computed(() => {
  const invites = snapshot.value?.invites
  if (!invites || !invites.sentAvailable)
    return '未读取'
  if (invites.alreadyCompanion)
    return '已同行'
  if (!invites.inviteOpen || invites.inviteDeadline <= now.value)
    return '未开放'
  return `剩余 ${Math.ceil((invites.inviteDeadline - now.value) / 60)} 分钟`
})
const tripLabel = computed(() => {
  const data = snapshot.value
  if (!data)
    return running.value ? '未读取' : '账号未运行'
  if (data.settlePending)
    return '归家待结算'
  return data.trip.endTime > now.value ? `${data.trip.dogName || '宠物'} · ${format(data.trip.endTime)} 归家` : '暂无进行中的旅程'
})
const guardHint = '当出游宠物正在农场看护时，优先安排另一只天工或高稀有度的空闲、休息宠物接替。换岗未确认则不派出原看护犬。'
const rules = [
  ['出行顺序', '先处理回信、归家结算和成长基金，再检查宠物与同游邀请。接受邀请时只选宠物，自己发起行程时才准备食物和玩具。'],
  ['品质优先', '先使用最高品质的可出游宠物，仅当该品质全部冷却或不可出游时才降到下一品质；同品质再按策略轮换。高品质宠物优先搭配库存中的高品质食物与玩具。'],
  ['看护换岗', guardHint],
  ['同游协同', '出发前优先接受有效邀请，没有合适邀请再单游。指定名单按同系统优先账号、其他好友的顺序处理；名单限制仅在选择对应模式时生效。'],
  ['等待指定好友', '邀请必须在本人出发后发送：指定好友空闲时正常出发并立即邀请；好友旅行剩余严格小于 1 小时则等待，剩余等于或超过 1 小时则自行出发并邀请。好友状态读取失败时暂缓出发。'],
  ['窗口补邀', '单游出发后立即向已配置且可邀请的好友发邀，首小时内继续补邀。已有同行者或邀请窗口关闭即停止。'],
  ['旅行纪念', '搜集奖励按不同卡片种类计算，一次合领所有可领档位。指定缺卡兑换单独设置，只有卡册、背包和成本均已确认才会尝试。赠送、索要及处理好友请求需手动确认。'],
]
useUnsavedEditGuard(dirty)
function canLeave() {
  return !saving.value && (!dirty.value || window.confirm('宠物游历配置尚未保存，确定放弃修改？'))
}
onBeforeRouteLeave(canLeave)
function close() {
  if (syncOpen.value) {
    if (!saving.value)
      syncOpen.value = false
  }
  else if (canLeave()) {
    emit('close')
  }
}
function chooseAccount(id: string) {
  if (id !== accountId.value && canLeave()) {
    accountId.value = id
    tab.value = 'config'
    targetError.value = ''
  }
}
watch(options, (items) => {
  if (accountId.value && !items.some(item => item.value === accountId.value) && !saving.value)
    accountId.value = ''
})
function setTargets(key: typeof targetGroups[number]['key'], values: string[]) {
  const other = key === 'travel_auto_invite_account_uids' ? 'travel_auto_invite_friend_uids' : 'travel_auto_invite_account_uids'
  const clean = [...new Set(values.map(value => value.trim()))]
  if (clean.some(value => !isTravelUid(value))) {
    targetError.value = '请输入有效的数字旅行 UID，或从同游好友列表中选择。'
    return
  }
  if (clean.length > 100 || clean.some(value => draft.value[other].includes(value))) {
    targetError.value = '每组最多 100 人，同一旅行 UID 只能出现在一组中。'
    return
  }
  targetError.value = ''
  draft.value[key] = clean
}
function openSync() {
  syncTargets.value = []
  syncFailed.value = []
  syncOpen.value = true
}
async function confirmSync() {
  const valid = syncTargets.value.filter(id => syncOptions.value.some(option => option.value === id))
  if (!valid.length || !active.value || saving.value)
    return
  syncFailed.value = await sync(valid)
  syncTargets.value = [...syncFailed.value]
  if (!syncFailed.value.length)
    syncOpen.value = false
}
</script>

<template>
  <NModal :show="true" :mask-closable="false" :close-on-esc="true" @update:show="value => !value && close()">
    <section class="travel-plugin" role="dialog" aria-modal="true" aria-label="宠物游历插件">
      <header class="plugin-title">
        <div class="title-line">
          <h2>宠物游历</h2><span>川蜀纪行</span>
        </div>
        <div class="account-line">
          <span>账号</span>
          <NSelect :value="accountId || null" :options="options" :disabled="saving || syncOpen" filterable placeholder="选择农场账号" aria-label="插件账号" @update:value="chooseAccount" />
        </div>
        <NButton quaternary circle :disabled="saving" aria-label="关闭插件" @click="close">
          <template #icon>
            <span class="i-carbon-close" />
          </template>
        </NButton>
      </header>
      <div class="plugin-toolbar">
        <nav aria-label="宠物游历页面">
          <button v-for="item in tabs" :key="item.value" type="button" :aria-pressed="tab === item.value" :disabled="syncOpen" @click="tab = item.value">
            {{ item.label }}
          </button>
        </nav>
        <label v-if="saved" class="master">在此账号启用 <NSwitch v-model:value="draft.travel_auto_enabled" :disabled="!editable || syncOpen" aria-label="在此账号启用宠物游历" /></label>
      </div>
      <div :key="tab" class="plugin-content">
        <div v-if="!active" class="notice">
          {{ now < TRAVEL_ACTIVITY_BEGIN_SEC ? '活动尚未开始' : '活动已结束' }} · {{ period }}
        </div>
        <div v-if="syncOpen" class="section">
          <h3>同步到其他账号</h3>
          <p>仅复制已保存的出行、看护、玩具、库存偏好和领奖策略。保留目标账号的启用状态、采购权限、同游设置及碎片兑换目标。</p>
          <NSelect v-model:value="syncTargets" multiple filterable :options="syncOptions" :disabled="saving" placeholder="选择接收策略的账号" aria-label="同步目标账号" />
          <p v-if="syncFailed.length" class="warn">
            需核对：{{ syncOptions.filter(item => syncFailed.includes(item.value)).map(item => item.label).join('、') }}
          </p>
        </div>
        <template v-else-if="tab === 'rules'">
          <div v-for="[title, content] in rules" :key="title" class="section">
            <h3>{{ title }}</h3><p>{{ content }}</p>
          </div>
        </template>
        <template v-else-if="tab === 'help'">
          <div class="section">
            <h3>有效期 · 北京时间</h3><p>{{ period }}</p>
          </div>
          <div class="section">
            <h3>保存与生效</h3><p>配置按账号保存。未运行时可以预先配置，启动后由后台每 10 分钟检查一次，无需保持本页面打开。活动结束后停止执行。</p>
          </div>
          <div class="section">
            <h3>同游名单</h3><p>从该账号的旅行好友中选择，或手动输入旅行 UID。优先账号也需要在游戏内是好友；本地账号编号、QQ 号不作为旅行 UID。</p>
          </div>
          <div class="section">
            <h3>旅行纪念</h3><p>仅允许核价后的金币采购，背包钻石食物只消耗现货。好友赠卡到账后同步卡册；手动索卡在「个人 → 宠物旅行 → 旅行纪念」选择持卡好友发出，不自动消耗每日索卡额度。</p>
          </div>
        </template>
        <div v-else-if="!accountId" class="empty">
          请选择要配置的农场账号
        </div>
        <div v-else-if="loading" class="empty" role="status">
          正在读取账号配置…
        </div>
        <div v-else-if="loadError" class="empty warn">
          {{ loadError }} <NButton size="small" @click="load">
            重试
          </NButton>
        </div>
        <template v-else-if="saved && tab === 'config'">
          <div class="section">
            <h3>出游与看护策略</h3>
            <div class="two">
              <div class="field">
                <span>宠物出游策略</span><NSelect v-model:value="draft.travel_auto_strategy" :options="strategies" :disabled="!canTravel" aria-label="宠物出游策略" />
              </div>
              <TravelOption v-model="draft.travel_auto_guard_swap" :disabled="!canTravel || draft.travel_auto_strategy === 'idle'" label="自动切换看护位" :hint="guardHint" />
              <TravelOption v-model="draft.travel_auto_start_trip" :disabled="!editable" label="自动出游" hint="关闭后仍可自动领取奖励，或为手动出发的旅程补邀。" />
              <TravelOption v-model="draft.travel_auto_claim_letter" :disabled="!editable" label="自动领取宠物来信" />
              <TravelOption v-model="draft.travel_auto_claim_settle" :disabled="!editable" label="自动领取游历结算" />
              <TravelOption v-model="draft.travel_auto_claim_pass" :disabled="!editable" label="自动领取成长基金" hint="仅领取已达成且可领取的档位，不解锁付费基金。" />
            </div>
          </div>
          <div class="section">
            <h3>行囊与采购（仅自行出发）</h3>
            <div class="two">
              <TravelOption :model-value="draft.travel_auto_buy_food && draft.travel_auto_buy_allow_gold" :disabled="!canTravel" label="缺货自动买金币食物" hint="无可用库存时，核对金币余额及商品报价后仅买一份。" @update:model-value="value => { draft.travel_auto_buy_food = value; draft.travel_auto_buy_allow_gold = value }" />
              <TravelOption :model-value="false" disabled label="允许自动买钻石食物" hint="当前仅支持金币采购，不会扣除钻石或点券。" />
              <TravelOption v-model="draft.travel_auto_prefer_owned_diamond_food" :disabled="!canTravel" label="优先消耗背包钻石食物" hint="只消耗背包现货，不会购买钻石食物。" />
              <TravelOption v-model="draft.travel_auto_take_toy" :disabled="!canTravel" label="自动携带高品质玩具" hint="高品质宠物优先搭配高品质库存玩具；无库存时不带玩具。" />
            </div>
          </div>
          <div class="section">
            <div class="line">
              <h3>同游协同</h3><NButton quaternary size="small" :disabled="!active || !running" :loading="refreshing" @click="refresh">
                刷新好友与卡册
              </NButton>
            </div>
            <div class="two">
              <div class="field">
                <span>收到同游邀请时</span><NSelect v-model:value="draft.travel_auto_join_mode" :options="joinModes" :disabled="!canTravel" aria-label="收到同游邀请时" />
              </div>
              <div class="field">
                <span>出发后自动邀请</span><NSelect :value="draft.travel_auto_invite ? 'selected' : 'off'" :options="inviteModes" :disabled="!editable" aria-label="出发后自动邀请" @update:value="value => draft.travel_auto_invite = value === 'selected'" />
              </div>
              <div class="field">
                <span>接邀最大已出发时长（分钟）</span><NInputNumber v-model:value="draft.travel_auto_join_max_minutes" :min="1" :max="60" :precision="0" :disabled="!canTravel || draft.travel_auto_join_mode === 'off'" button-placement="both" aria-label="接邀最大已出发时长" />
              </div>
              <TravelOption v-model="draft.travel_auto_wait_friend" :disabled="!canTravel" label="等待指定好友同游" hint="邀请只能在本人出发后发送：好友空闲时正常出发并立即邀请；旅行剩余严格小于 1 小时就等待，等于或超过 1 小时自行出发并邀请。" />
            </div>
            <p v-if="tripError" class="warn">
              {{ tripError }}
            </p>
            <p v-else-if="!running">
              账号尚未运行，可先输入旅行 UID。名单只用于已确认的同游好友。
            </p>
            <p v-else-if="snapshot?.invites.sentAvailable === false" class="warn">
              好友列表暂不可用。已保存的名单仍保留，本轮不会自动邀请。
            </p>
            <p v-else-if="needsTargets && !selectedCount">
              当前指定名单为空，指定好友接邀、等待与自动发邀均不会执行；接收所有有效邀请不受名单限制。
            </p>
            <div v-for="group in targetGroups" :key="group.key" class="targets">
              <div class="line">
                <span>{{ group.label }} <b>{{ draft[group.key].length }}</b></span><NButton size="small" :disabled="!editable" @click="openTarget = openTarget === group.key ? '' : group.key">
                  <template #icon>
                    <span class="i-carbon-user-follow" />
                  </template>{{ group.button }}
                </NButton>
              </div>
              <NSelect :show="openTarget === group.key" :value="draft[group.key]" multiple filterable tag clearable :options="group.key === 'travel_auto_invite_account_uids' ? priorityOptions : friendOptions" :disabled="!editable" :aria-label="group.label" placeholder="选择同游好友，或输入旅行 UID 后回车" @update:show="value => openTarget = value ? group.key : ''" @update:value="values => setTargets(group.key, values)" />
            </div>
            <p v-if="targetError" class="warn" role="alert">
              {{ targetError }}
            </p>
          </div>
          <div class="section">
            <div class="line">
              <h3>旅行纪念</h3><span v-if="snapshot?.bagAvailable && !tripError">持有 {{ snapshot.cardChip.count }} 碎片</span>
            </div>
            <TravelOption v-model="draft.travel_auto_claim_card_rewards" :disabled="!editable" label="自动领取卡册搜集奖励" hint="每轮合领所有已达成的未领档位。无需自动出游，领取不消耗碎片。" />
            <div class="field">
              <span>用碎片解锁指定缺卡</span><NSelect v-model:value="draft.travel_auto_unlock_card_id" filterable :options="cardOptions" :disabled="!editable" aria-label="用碎片解锁指定缺卡" />
            </div>
            <p v-if="draft.travel_auto_unlock_card_id">
              只兑换选中的一张。已收录、碎片不足或卡册读取失败时不消耗碎片。
            </p>
            <p v-else-if="!snapshot?.cardBookAvailable || !snapshot?.bagAvailable">
              读取卡册与库存后可选择缺卡，默认不消耗碎片。
            </p>
          </div>
        </template>
        <template v-else-if="saved && tab === 'status'">
          <div class="section">
            <div class="line">
              <h3>当前状态 · 已保存配置</h3><NButton size="small" :loading="refreshing" :disabled="!active" @click="refresh">
                刷新
              </NButton>
            </div>
            <div class="facts">
              <div>后台策略<strong>{{ !active ? '活动期外' : !saved.travel_auto_enabled ? '未启用' : running ? '已启用' : '等待账号启动' }}</strong></div><div>当前行程<strong>{{ tripLabel }}</strong></div><div>邀请窗口<strong>{{ windowLabel }}</strong></div>
            </div>
            <p v-if="tripError" class="warn">
              {{ tripError }}{{ snapshot ? '，已保留上次读取的状态。' : '' }}
            </p>
            <p v-for="message in snapshot?.warnings" :key="message" class="warn">
              {{ message }}
            </p>
          </div>
          <div class="section">
            <h3>最近运行日志</h3>
            <p v-if="logsError" class="warn">
              {{ logsError }}
            </p>
            <p v-else-if="!logs.length">
              {{ refreshing ? '正在读取…' : '暂无宠物游历运行记录' }}
            </p>
            <div v-for="(row, index) in logs" :key="`${row.ts}-${index}`" class="log">
              <time>{{ row.time }}</time><span :class="{ warn: row.meta?.result === 'error' }">{{ row.msg }}</span>
            </div>
          </div>
        </template>
      </div>
      <footer class="actions">
        <span v-if="feedback" :class="{ warn: warning }" role="status">{{ feedback }}</span>
        <span v-else-if="dirty">有未保存的修改</span>
        <template v-if="syncOpen">
          <NButton :disabled="saving" @click="syncOpen = false">
            返回
          </NButton>
          <NButton type="primary" :loading="saving" :disabled="!active || !syncTargets.length" @click="confirmSync">
            确认同步（{{ syncTargets.length }}）
          </NButton>
        </template>
        <template v-else>
          <NButton :disabled="!dirty || saving" @click="revert(); targetError = ''">
            撤销修改
          </NButton>
          <NButton :disabled="saving" @click="close">
            关闭
          </NButton>
          <NButton :disabled="!editable || dirty || !syncOptions.length" :title="dirty ? '请先保存当前策略' : ''" @click="openSync">
            同步到其他账号
          </NButton>
          <NButton type="primary" :loading="saving" :disabled="!editable || !dirty" @click="save">
            保存
          </NButton>
        </template>
      </footer>
    </section>
  </NModal>
</template>

<style scoped>
.travel-plugin {
  width: min(980px, calc(100vw - 40px));
  height: min(1160px, calc(100dvh - 52px));
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  color: var(--ui-ink);
  background: var(--ui-surface-solid, var(--ui-surface));
  border: 1px solid var(--ui-border);
  border-radius: 16px;
  box-shadow: var(--ui-shadow-lg);
  font-size: 13px;
}
.plugin-title,
.title-line,
.account-line,
.plugin-toolbar,
.master,
.line,
.actions,
nav {
  display: flex;
  align-items: center;
  gap: 10px;
}
.plugin-title,
.plugin-toolbar,
.actions {
  margin: 0 24px;
  flex-shrink: 0;
}
.plugin-title {
  padding: 17px 0;
  border-bottom: 1px solid var(--ui-border);
}
.title-line {
  margin-right: auto;
}
.title-line span,
.account-line > span,
p,
time,
.facts,
.line > b,
.actions > span {
  color: var(--ui-muted);
}
h2,
h3,
p {
  margin: 0;
}
h2 {
  font-size: 17px;
  font-weight: 750;
}
h3 {
  font-size: 14px;
  font-weight: 700;
}
.account-line {
  flex: 0 1 265px;
  min-width: 0;
}
.account-line > span {
  white-space: nowrap;
}
.plugin-toolbar {
  justify-content: space-between;
  padding-top: 8px;
  border-bottom: 1px solid var(--ui-border);
}
nav {
  min-width: 0;
  gap: 17px;
  overflow-x: auto;
}
nav button {
  flex: none;
  font-size: 13px;
  color: var(--ui-muted);
  padding: 13px 3px;
  background: none;
  border: 0;
  border-bottom: 2px solid transparent;
  cursor: pointer;
}
nav button[aria-pressed='true'] {
  font-weight: 700;
  border-color: var(--ui-primary);
  color: var(--ui-ink);
}
.master {
  flex-shrink: 0;
  font-size: 12px;
  padding: 5px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
}
.plugin-content {
  min-height: 0;
  overflow-y: auto;
  flex: 1;
  padding: 0 24px;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.section,
.field,
.targets {
  display: grid;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
.section {
  padding: 19px 0;
  gap: 14px;
}
.section + .section {
  border-top: 1px solid var(--ui-border);
}
.line {
  justify-content: space-between;
}
.line b {
  padding-left: 6px;
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: 500;
}
.two,
.facts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 11px 16px;
  align-items: end;
}
.field,
.targets {
  gap: 7px;
}
.field :deep(.n-input-number) {
  width: 120px;
}
.targets :deep(.n-base-selection-tags) {
  padding-block: 6px;
}
.targets :deep(.n-base-selection-tag-wrapper) {
  max-width: 100%;
}
.facts {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: stretch;
}
.facts > div {
  padding: 14px;
  border-radius: 10px;
  background: var(--ui-surface-soft);
}
.facts strong {
  display: block;
  margin-top: 5px;
  color: var(--ui-ink);
  overflow-wrap: anywhere;
}
p,
.log,
.notice,
.empty {
  overflow-wrap: anywhere;
  line-height: 1.65;
}
.log {
  display: flex;
  gap: 14px;
}
time {
  flex: none;
  font-variant-numeric: tabular-nums;
}
.warn,
.notice {
  color: var(--ui-danger);
}
.notice {
  padding: 10px 0;
}
.empty {
  padding: 52px 0;
  text-align: center;
}
.actions {
  border-top: 1px solid var(--ui-border);
  justify-content: flex-end;
  flex-wrap: wrap;
  padding: 14px 0;
}
.actions > span {
  margin-right: auto;
  font-size: 12px;
  flex: 1 1 145px;
}
.actions > .warn {
  color: var(--ui-danger);
}
@media (max-width: 680px) {
  .travel-plugin {
    width: 100vw;
    height: 100dvh;
    border: 0;
    border-radius: 0;
    padding-block: env(safe-area-inset-top) env(safe-area-inset-bottom);
  }
  .plugin-title,
  .plugin-toolbar,
  .actions {
    margin-inline: 14px;
    gap: 6px;
  }
  .plugin-title {
    padding: 11px 0;
  }
  .title-line span,
  .account-line > span {
    display: none;
  }
  .title-line {
    flex: none;
  }
  .account-line {
    flex: 0 1 195px;
  }
  .plugin-toolbar {
    flex-wrap: wrap-reverse;
  }
  nav {
    flex-basis: 100%;
    gap: 7px;
    justify-content: space-between;
  }
  nav button {
    padding: 9px 0;
    font-size: 12px;
  }
  .master {
    width: 100%;
    justify-content: space-between;
  }
  .plugin-content {
    padding-inline: 14px;
  }
  .two,
  .facts {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
  .section {
    gap: 11px;
    padding: 15px 0;
  }
  .log {
    display: grid;
    gap: 2px;
  }
  .actions {
    padding-block: 10px;
  }
  .actions > span {
    flex-basis: 100%;
  }
  .actions :deep(.n-button) {
    padding-inline: 8px;
    font-size: 12px;
  }
}
</style>
