<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { useMessage } from 'naive-ui'
import { storeToRefs } from 'pinia'
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api from '@/api'
import GiftCodeRedeem from '@/components/GiftCodeRedeem.vue'
import { useSnowShareStore } from '@/components/plugins/useSnowShare'
import { useAccountStore } from '@/stores/account'
import { QINGMEI_BEGIN_SEC, QINGMEI_END_SEC, qingMeiActive, qingMeiConfig } from '@/utils/qingmei-activity-window'
import { snowActive, snowPeriod, snowStart } from '@/utils/snow-share'
import { isTravelActivityActive, TRAVEL_ACTIVITY_BEGIN_SEC, TRAVEL_ACTIVITY_END_SEC } from '@/utils/travel-activity-window'

const TravelAutomationPlugin = defineAsyncComponent(() => import('@/components/plugins/TravelAutomationPlugin.vue'))
const SnowSharePlugin = defineAsyncComponent(() => import('@/components/plugins/SnowSharePlugin.vue'))
const snow = useSnowShareStore()
const route = useRoute()
const router = useRouter()
type PluginId = 'gift-code'
const accountStore = useAccountStore()
const { currentAccountId } = storeToRefs(accountStore)
const selectedPlugin = ref<PluginId | null>(null)
const message = useMessage()
const { archivedPlugins } = storeToRefs(snow)
const showArchive = ref(false)
const pluginNames: Record<string, string> = { travel: '宠物游历', qingmei: '琼酿换万金', gift: '口令兑换', 'snow-share': '雪乡分享有礼' }
function uninstallPlugin(id: string) {
  if (!archivedPlugins.value.includes(id)) archivedPlugins.value.push(id)
  if (id === 'travel') travelOpen.value = false
  if (id === 'qingmei') qingMeiOpen.value = false
  if (id === 'gift') selectedPlugin.value = null
  message.success('插件已移至卸载区；重新安装即可恢复显示。')
}
function installPlugin(id: string) {
  archivedPlugins.value = archivedPlugins.value.filter(item => item !== id)
  message.success('插件已重新安装。')
}
const accountLabel = computed(() => {
  const account = accountStore.currentAccount
  return account?.name || account?.nick || (currentAccountId.value ? String(currentAccountId.value) : '未选择账号')
})
const accountRunning = computed(() => accountStore.currentAccount?.running === true)
const formatDate = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23' })
const travelPeriod = [TRAVEL_ACTIVITY_BEGIN_SEC, TRAVEL_ACTIVITY_END_SEC].map(sec => formatDate.format(sec * 1000)).join(' – ')
const travelOpen = ref(false)
const travelEnabled = ref<boolean | null>(null)
const clockOffset = ref(0)
const clock = ref(Date.now())
const nowSec = computed(() => Math.floor((clock.value + clockOffset.value) / 1000))
const snowAvailable = computed(() => snowActive(nowSec.value * 1000))
const snowOpen = computed(() => route.query.plugin === 'snow-share' && snowAvailable.value && !archivedPlugins.value.includes('snow-share'))
const snowState = computed(() => {
  if (!snowAvailable.value)
    return nowSec.value * 1000 < snowStart ? '未开始' : '已结束'
  return snow.settings.enabled ? `每日 ${snow.settings.start} – ${snow.settings.end}` : '提醒未开启'
})
watch(snowOpen, (open) => {
  if (open) {
    selectedPlugin.value = null
    travelOpen.value = false
    qingMeiOpen.value = false
  }
})
function closeDetail() {
  selectedPlugin.value = null
  if (route.query.plugin === 'snow-share')
    router.replace({ query: { ...route.query, plugin: undefined } })
}
const travelActive = computed(() => isTravelActivityActive(nowSec.value))
const travelState = computed(() => {
  if (!travelActive.value)
    return nowSec.value < TRAVEL_ACTIVITY_BEGIN_SEC ? '未开始' : '已结束'
  if (!currentAccountId.value || travelEnabled.value === null)
    return '按账号配置'
  return travelEnabled.value ? (accountRunning.value ? '已启用' : '已启用 · 等待启动') : '未启用'
})
const QingMeiAutomationPlugin = defineAsyncComponent(() => import('@/components/plugins/QingMeiAutomationPlugin.vue'))
const qingMeiOpen = ref(false)
const qingMeiPeriod = [QINGMEI_BEGIN_SEC, QINGMEI_END_SEC].map(sec => formatDate.format(sec * 1000)).join(' – ')
const qingMeiSettings = ref<ReturnType<typeof qingMeiConfig> | null>(null)
const qingMeiState = computed(() => {
  if (!qingMeiActive(nowSec.value))
    return nowSec.value < QINGMEI_BEGIN_SEC ? '未开始' : '已结束'
  if (!qingMeiSettings.value)
    return '按账号配置'
  const enabled = Object.values(qingMeiConfig(qingMeiSettings.value, nowSec.value)).includes(true)
  return enabled ? (accountRunning.value ? '已启用' : '已启用 · 等待启动') : '未启用'
})
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  timer = setInterval(() => clock.value = Date.now(), 1000)
})
onUnmounted(() => clearInterval(timer))
watch([currentAccountId, travelOpen, qingMeiOpen], async ([id, open, brewing], _old, onCleanup) => {
  if (open || brewing)
    return
  travelEnabled.value = null
  qingMeiSettings.value = null
  if (!id)
    return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  try {
    const { data } = await api.get('/api/settings', { headers: { 'x-account-id': id }, signal: controller.signal, skipErrorToast: true } as any)
    if (controller.signal.aborted || !data?.ok)
      return
    if (Number(data.data?.serverTime) > 0) {
      clock.value = Date.now()
      clockOffset.value = Number(data.data.serverTime) * 1000 - clock.value
    }
    if (typeof data.data?.automation?.qingmei_auto_claim_seed === 'boolean')
      qingMeiSettings.value = qingMeiConfig(data.data.automation, nowSec.value)
    if (typeof data.data?.automation?.travel_auto_enabled === 'boolean')
      travelEnabled.value = data.data.automation.travel_auto_enabled
  }
  catch { /* 插件仍可单独打开并重试读取。 */ }
}, { immediate: true })
</script>

<template>
  <section class="plugin-center">
    <header class="center-header">
      <div class="center-header__title">
        <span class="center-header__mark"><span class="i-carbon-application" aria-hidden="true" /></span>
        <div><span class="overline">农场工具箱</span><h1>插件中心</h1></div>
        <span v-if="!selectedPlugin && !snowOpen" class="plugin-count">{{ Object.keys(pluginNames).length }} 个插件</span>
      </div>
      <div class="account-chip" :class="{ 'is-running': accountRunning }" :title="accountLabel">
        <span class="account-chip__dot" aria-hidden="true" />
        <span class="account-chip__label">{{ accountLabel }}</span>
        <small v-if="currentAccountId">{{ accountRunning ? '运行中' : '未运行' }}</small>
      </div>
    </header>

    <template v-if="!selectedPlugin && !snowOpen">
      <div class="directory-heading">
        <div><h2>为农场添一点便利</h2><p>按需打开工具，操作与结果随当前账号独立展示。</p></div><span class="directory-heading__label">全部插件</span>
      </div>
      <div class="plugin-grid">
        <article v-if="!archivedPlugins.includes('snow-share')" class="plugin-card plugin-card--snow" :class="{ 'is-expired': !snowAvailable }">
          <div class="plugin-card__top">
            <span class="plugin-card__icon"><span class="i-carbon-snow" aria-hidden="true" /></span>
            <span class="category-label">福利工具 · 游戏商城</span>
          </div>
          <div class="plugin-card__content">
            <div class="plugin-card__title"><h3>雪乡分享有礼</h3><span class="new-badge">{{ snowState }}</span></div>
            <p>每天提醒一次，手动打开 QQ 分享卡片，查看今日祈愿券是否可领。</p>
          </div>
          <div class="capability-list">
            <span><span class="i-carbon-alarm" />按账号提醒</span><span><span class="i-carbon-link" />原卡片</span><span><span class="i-carbon-gift" />领取状态</span>
          </div>
          <footer class="plugin-card__footer">
            <span>北京时间 {{ snowPeriod }}</span>
            <NButton secondary size="small" @click="uninstallPlugin('snow-share')">卸载</NButton>
            <NButton type="primary" :disabled="!snowAvailable" @click="router.push({ query: { ...route.query, plugin: 'snow-share' } })">
              {{ snowAvailable ? '打开插件' : snowState }}
            </NButton>
          </footer>
        </article>
        <article v-if="!archivedPlugins.includes('travel')" class="plugin-card plugin-card--travel" :class="{ 'is-expired': !travelActive }">
          <div class="plugin-card__top">
            <span class="plugin-card__icon"><span class="i-fa-solid-paw" aria-hidden="true" /></span>
            <span class="category-label">农场玩法 · 川蜀纪行</span>
          </div>
          <div class="plugin-card__content">
            <div class="plugin-card__title">
              <h3>宠物游历</h3><span class="new-badge">{{ travelState }}</span>
            </div>
            <p>安排出游与看护轮换，按库存准备行囊。在邀请窗口内为指定好友补邀，归家后领取奖励。</p>
          </div>
          <div class="capability-list" aria-label="宠物游历能力">
            <span><span class="i-carbon-map" />出行策略</span><span><span class="i-carbon-user-multiple" />同游协同</span><span><span class="i-carbon-image" />旅行纪念</span>
          </div>
          <footer class="plugin-card__footer">
            <span>{{ travelPeriod }}</span>
            <NButton secondary size="small" @click="uninstallPlugin('travel')">卸载</NButton><NButton type="primary" :disabled="!travelActive" @click="travelOpen = true">
              {{ travelActive ? '配置插件' : travelState }}<template #icon>
                <span class="i-carbon-settings-adjust" />
              </template>
            </NButton>
          </footer>
        </article>
        <article v-if="!archivedPlugins.includes('qingmei')" class="plugin-card plugin-card--qingmei" :class="{ 'is-expired': !qingMeiActive(nowSec) }">
          <div class="plugin-card__top">
            <span class="plugin-card__icon"><span class="i-fa-solid-wine-bottle" aria-hidden="true" /></span>
            <span class="category-label">农场玩法 · 限时酿造</span>
          </div>
          <div class="plugin-card__content">
            <div class="plugin-card__title">
              <h3>琼酿换万金</h3><span class="new-badge">{{ qingMeiState }}</span>
            </div>
            <p>每日领取黑布林种子，按需购买点券礼包。黑布林达到设定数量后自动酿造，满 3 轮分享，以 1.5 倍结算。</p>
          </div>
          <div class="capability-list" aria-label="琼酿换万金能力">
            <span><span class="i-carbon-sprout" />每日领种</span><span><span class="i-carbon-gift" />点券礼包</span><span><span class="i-carbon-renew" />自动酿造</span>
          </div>
          <footer class="plugin-card__footer">
            <span>{{ qingMeiPeriod }}</span>
            <NButton secondary size="small" @click="uninstallPlugin('qingmei')">卸载</NButton><NButton type="primary" :disabled="!qingMeiActive(nowSec)" @click="qingMeiOpen = true">
              {{ qingMeiActive(nowSec) ? '配置插件' : qingMeiState }}<template #icon>
                <span class="i-carbon-settings-adjust" />
              </template>
            </NButton>
          </footer>
        </article>
        <article v-if="!archivedPlugins.includes('gift')" class="plugin-card plugin-card--gift">
          <div class="plugin-card__top">
            <span class="plugin-card__icon"><span class="i-carbon-gift" aria-hidden="true" /></span><span class="category-label">福利工具</span>
          </div>
          <div class="plugin-card__content">
            <div class="plugin-card__title">
              <h3>口令兑换</h3><span class="new-badge">新功能</span>
            </div><p>快速选择或输入兑换口令，等待奖励邮件，清楚区分已成功、待确认与失败。</p>
          </div>
          <div class="capability-list" aria-label="插件能力">
            <span><span class="i-carbon-flash" aria-hidden="true" />5 个快速口令</span><span><span class="i-carbon-email" aria-hidden="true" />奖励邮件确认</span>
          </div>
          <footer class="plugin-card__footer">
            <span>当前账号 · 手动兑换</span><NButton secondary size="small" @click="uninstallPlugin('gift')">卸载</NButton><NButton type="primary" @click="selectedPlugin = 'gift-code'">
              打开兑换<template #icon>
                <span class="i-carbon-arrow-right" />
              </template>
            </NButton>
          </footer>
        </article>
      </div>
      <section class="uninstall-area">
        <button class="archive-toggle" type="button" @click="showArchive = !showArchive">卸载区 <span>{{ archivedPlugins.length }}</span><span aria-hidden="true">{{ showArchive ? '−' : '+' }}</span></button>
        <div v-if="showArchive" class="archive-list">
          <p v-if="!archivedPlugins.length">暂无卸载的插件。卸载后入口将隐藏，插件配置保留。</p>
          <div v-for="id in archivedPlugins" :key="id" class="archive-item"><span>{{ pluginNames[id] || id }}</span><NButton size="small" type="primary" @click="installPlugin(id)">重新安装</NButton></div>
        </div>
      </section>      <div v-if="!currentAccountId || !accountRunning" class="directory-note" role="status">
        <span class="i-carbon-information" aria-hidden="true" /><span>{{ !currentAccountId ? '选择账号后即可配置插件或兑换口令。' : '当前账号未运行，可先保存策略。启动账号后生效。' }}</span>
      </div>
    </template>

    <nav v-if="selectedPlugin || snowOpen" class="detail-toolbar" aria-label="插件导航">
      <NButton quaternary size="small" @click="closeDetail">
        <template #icon>
          <span class="i-carbon-arrow-left" />
        </template>插件列表
      </NButton><span class="detail-toolbar__divider" /><span>{{ snowOpen ? '雪乡分享有礼' : '口令兑换' }}</span>
    </nav>
    <SnowSharePlugin v-if="snowOpen" :key="snow.key" :now-sec="nowSec" />
    <TravelAutomationPlugin v-if="travelOpen" :now-sec="nowSec" @close="travelOpen = false" />
    <QingMeiAutomationPlugin v-if="qingMeiOpen" :now-sec="nowSec" :period="qingMeiPeriod" @close="qingMeiOpen = false" />
    <GiftCodeRedeem v-show="selectedPlugin === 'gift-code'" :active="selectedPlugin === 'gift-code'" />
  </section>
</template>

<style scoped>
.plugin-center {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 21px;
  padding-bottom: 16px;
  color: var(--ui-ink);
}
.center-header {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 17px;
  border-bottom: 1px solid var(--ui-border);
}
.center-header__title {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 11px;
}
.center-header__mark {
  display: grid;
  flex: none;
  width: 39px;
  height: 39px;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--ui-primary) 14%, transparent);
  border-radius: 12px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 20px;
}
.center-header__title h1 {
  margin: 1px 0 0;
  color: var(--ui-ink);
  font-size: 21px;
  font-weight: 750;
  line-height: 1.25;
  letter-spacing: -0.03em;
}
.overline {
  color: var(--ui-subtle);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.1em;
}
.plugin-count {
  align-self: flex-end;
  margin: 0 0 3px 2px;
  color: var(--ui-subtle);
  font-size: 11px;
  white-space: nowrap;
}
.account-chip {
  display: flex;
  max-width: min(42%, 300px);
  align-items: center;
  gap: 7px;
  padding: 7px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 9px;
  background: var(--ui-surface);
  font-size: 11px;
}
.account-chip__dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ui-subtle);
}
.account-chip.is-running .account-chip__dot {
  background: var(--ui-primary);
  box-shadow: 0 0 0 3px var(--ui-primary-soft);
}
.account-chip__label {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.account-chip > small {
  flex: none;
  color: var(--ui-subtle);
  font-size: 10px;
}
.directory-heading {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 15px;
  padding: 2px 0 0;
}
.directory-heading h2 {
  margin: 0;
  color: var(--ui-ink);
  font-size: 16px;
  font-weight: 700;
}
.directory-heading p {
  margin: 5px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.6;
}
.directory-heading__label {
  flex: none;
  padding-bottom: 2px;
  color: var(--ui-subtle);
  font-size: 10px;
}
.plugin-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px;
}
.plugin-card {
  display: flex;
  position: relative;
  min-width: 0;
  flex-direction: column;
  overflow: hidden;
  padding: 24px;
  border: 1px solid var(--ui-border);
  border-radius: 20px;
  background: var(--ui-surface);
  box-shadow: var(--ui-shadow-sm);
}
.plugin-card--snow {
  --card-accent: #3584b9;
  --card-soft: color-mix(in srgb, var(--card-accent) 12%, var(--ui-surface));
}
.plugin-card--travel {
  --card-accent: #c47a32;
  --card-soft: color-mix(in srgb, var(--card-accent) 12%, var(--ui-surface));
}
.plugin-card--qingmei {
  --card-accent: #a35691;
  --card-soft: color-mix(in srgb, var(--card-accent) 12%, var(--ui-surface));
}
.plugin-card.is-expired {
  filter: grayscale(1);
  opacity: 0.75;
}
.plugin-card--gift {
  --card-accent: var(--ui-primary);
  --card-soft: var(--ui-primary-soft);
}
.plugin-card::before {
  position: absolute;
  top: 0;
  right: 24px;
  left: 24px;
  height: 2px;
  background: color-mix(in srgb, var(--card-accent) 48%, transparent);
  content: '';
}
.plugin-card__top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.plugin-card__icon {
  display: grid;
  flex: none;
  width: 52px;
  height: 52px;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--card-accent) 12%, transparent);
  border-radius: 16px;
  background: var(--card-soft);
  color: var(--card-accent);
  font-size: 27px;
}
.category-label {
  margin-top: 2px;
  padding: 4px 8px;
  border-radius: 6px;
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
  font-size: 10px;
}
.plugin-card__content {
  min-width: 0;
  margin-top: 19px;
}
.plugin-card__title {
  display: flex;
  min-width: 0;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.plugin-card__title h3 {
  margin: 0;
  color: var(--ui-ink);
  font-size: 17px;
  font-weight: 750;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.new-badge {
  padding: 2px 6px;
  border-radius: 5px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 9px;
  font-weight: 650;
}
.plugin-card__content p {
  margin: 9px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.8;
  overflow-wrap: anywhere;
}
.capability-list {
  display: flex;
  flex: 1;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 9px 17px;
  margin-top: 17px;
  padding-bottom: 23px;
}
.capability-list > span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--ui-muted);
  font-size: 11px;
}
.capability-list > span > span {
  color: var(--card-accent);
  font-size: 14px;
}
.plugin-card__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding-top: 16px;
  border-top: 1px solid var(--ui-border);
}
.plugin-card__footer > span {
  color: var(--ui-subtle);
  font-size: 10px;
}
.plugin-card__footer :deep(.n-button) {
  flex: none;
}
.uninstall-area {
  padding: 16px 18px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-surface);
}
.archive-toggle {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  border: 0;
  background: transparent;
  color: var(--ui-ink);
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
.archive-toggle span:nth-child(2) { color: var(--ui-subtle); font-size: 12px; }
.archive-list { margin-top: 12px; border-top: 1px solid var(--ui-border); }
.archive-list p { color: var(--ui-muted); font-size: 12px; }
.archive-item { display:flex; justify-content:space-between; align-items:center; padding:10px 0; border-bottom:1px solid var(--ui-border); color:var(--ui-muted); }
.directory-note {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 0 2px;
  color: var(--ui-subtle);
  font-size: 11px;
  line-height: 1.65;
}
.directory-note > span:first-child {
  flex: none;
  margin-top: 2px;
  font-size: 14px;
}
.detail-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: -5px;
  color: var(--ui-muted);
  font-size: 12px;
}
.detail-toolbar__divider {
  width: 1px;
  height: 13px;
  background: var(--ui-border-strong);
}
@media (max-width: 760px) {
  .plugin-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 15px;
  }
  .plugin-card {
    padding: 21px;
  }
  .capability-list {
    flex: none;
    padding-bottom: 18px;
  }
}
@media (max-width: 600px) {
  .plugin-center {
    gap: 17px;
  }
  .center-header {
    gap: 10px;
    padding-bottom: 14px;
  }
  .center-header__title {
    gap: 8px;
  }
  .center-header__mark {
    width: 33px;
    height: 33px;
    border-radius: 10px;
    font-size: 18px;
  }
  .center-header__title h1 {
    font-size: 18px;
  }
  .plugin-count,
  .directory-heading__label,
  .account-chip > small {
    display: none;
  }
  .account-chip {
    max-width: 42%;
    padding: 6px 8px;
    font-size: 10px;
  }
  .directory-heading h2 {
    font-size: 15px;
  }
  .directory-heading p {
    font-size: 11px;
  }
  .plugin-card {
    padding: 20px;
    border-radius: 17px;
  }
  .plugin-card__icon {
    width: 46px;
    height: 46px;
    border-radius: 14px;
    font-size: 24px;
  }
  .plugin-card__content {
    margin-top: 15px;
  }
  .plugin-card__title h3 {
    font-size: 16px;
  }
}
</style>


