<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { useMessage } from 'naive-ui'
import { NButton } from 'naive-ui/es/button'
import { NSwitch } from 'naive-ui/es/switch'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useAccountStore } from '@/stores/account'
import { useSnowShareFlowStore } from '@/stores/snow-share-flow'
import { snowActive, snowPeriod, snowTime, validCard, validWindow } from '@/utils/snow-share'
import { canClaimSnowShare, snowShareClaimDisabledReason, snowShareStatusLabel } from '@/utils/snow-share-flow'
import SnowShareAutomation from './SnowShareAutomation.vue'
import { useSnowShareStore } from './useSnowShare'

const props = defineProps<{ nowSec: number }>()
const snow = useSnowShareStore()
const account = useAccountStore()
const flow = useSnowShareFlowStore()
const message = useMessage()
const draft = ref({ ...snow.settings })
const day = computed(() => snowTime(props.nowSec * 1000).day)
const running = computed(() => !!snow.key && account.currentAccount?.running === true)
const link = computed(() => validCard(draft.value.url) ? draft.value.url : '')
const problem = computed(() => {
  if (!validWindow(draft.value))
    return '请填写同一天内的时间段，结束时间必须晚于开始时间。'
  if (draft.value.url && !link.value)
    return '请填写 QQ 原始卡片的 HTTPS 链接，不要填登录地址或服务器地址。'
  return ''
})
function save() {
  if (!problem.value && snow.save(draft.value))
    message.success('已保存当前账号的设置')
}
function refresh() {
  if (running.value && snowActive(props.nowSec * 1000) && !document.hidden)
    void flow.refresh(account.currentAccountId)
}
const canClaim = computed(() => running.value
  && snowActive(props.nowSec * 1000)
  && canClaimSnowShare(flow.state)
  && !flow.loading
  && !flow.claiming)
const claimReason = computed(() => snowShareClaimDisabledReason(flow.state, running.value, snowActive(props.nowSec * 1000)))
function claim() {
  if (canClaim.value)
    void flow.claim(account.currentAccountId)
}
onMounted(() => {
  watch([running, day, () => account.currentAccountId], () => {
    flow.reset()
    refresh()
  }, { immediate: true })
})
const refreshTimer = setInterval(refresh, 15000)
onBeforeUnmount(() => clearInterval(refreshTimer))
useEventListener(document, 'visibilitychange', refresh)
onBeforeUnmount(flow.reset)
const status = computed(() => {
  if (!running.value)
    return '账号未运行，无法查询分享资格'
  if (flow.loading)
    return '正在查询分享资格…'
  if (flow.error)
    return flow.error
  return snowShareStatusLabel(flow.state)
})
</script>

<template>
  <p v-if="!snow.key" role="status">
    请先选择农场账号。
  </p>
  <div v-else class="snow-body">
    <SnowShareAutomation />
    <section class="snow-panel">
      <div class="snow-row">
        <h2>每日分享提醒（本机）</h2>
        <NSwitch v-model:value="draft.enabled" aria-label="每日分享提醒" />
      </div>
      <p>此开关仅控制页面可见时的每日提醒，不影响后台自动任务；也可自行在 QQ 中完成分享和点击。</p>
      <div class="times">
        <label>开始<input v-model="draft.start" type="time"></label>
        <label>结束<input v-model="draft.end" type="time"></label>
      </div>
      <label>QQ 原始卡片链接（可选）
        <input v-model.trim="draft.url" type="url" autocomplete="off" spellcheck="false" placeholder="https://…" maxlength="4096">
      </label>
      <p>链接只保存在本地；点击原始卡片按钮后，请在 QQ 中完成分享。</p>
      <p v-if="problem || snow.error" class="error" role="alert">
        {{ problem || snow.error }}
      </p>
      <div class="snow-row">
        <NButton type="primary" :disabled="!!problem" @click="save">
          保存设置
        </NButton>
        <NButton v-if="link" tag="a" :href="link" target="_blank" rel="noopener noreferrer" secondary>
          打开原始卡片
        </NButton>
      </div>
    </section>
    <section class="snow-panel">
      <h2>领取分享礼</h2>
      <p>雪乡分享礼 · 愿望券 × 1</p>
      <strong role="status" :class="{ error: !!flow.error }">{{ status }}</strong>
      <p v-if="flow.notice" class="notice" role="status">{{ flow.notice }}</p>
      <p v-if="flow.state?.status === 'waiting_share'">分享条件尚未达成，可配置后台自动任务，或在 QQ 中分享并由其他账号点击。</p>
      <div class="snow-row">
        <NButton :loading="flow.loading" :disabled="!running || !snowActive(props.nowSec * 1000) || flow.loading" @click="refresh">
          刷新资格
        </NButton>
        <NButton type="primary" :loading="flow.claiming" :disabled="!canClaim" :title="claimReason" @click="claim">
          领取分享礼
        </NButton>
        <RouterLink :to="{ name: 'game-mall' }">
          前往游戏商城 →
        </RouterLink>
      </div>
      <p>活动时间（北京时间）<br>{{ snowPeriod }}</p>
    </section>
  </div>
</template>

<style scoped>
.snow-body {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
  gap: 16px;
  align-items: start;
}
.snow-panel {
  display: grid;
  min-width: 0;
  gap: 14px;
  padding: 20px;
  border-radius: 18px;
  background: var(--ui-surface);
  border: 1px solid var(--ui-border);
}
.snow-row {
  display: flex;
  gap: 10px;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
}
.times {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
h2 {
  font-size: 16px;
  margin: 0;
}
label {
  display: grid;
  min-width: 0;
  gap: 6px;
  font-size: 13px;
}
input {
  width: 100%;
  min-width: 0;
  padding: 10px;
  background: var(--ui-surface-soft);
  border: 1px solid var(--ui-border);
  border-radius: 9px;
  color: var(--ui-ink);
}
p {
  font-size: 12px;
  color: var(--ui-muted);
  margin: 0;
  line-height: 1.7;
}
a,
strong {
  color: var(--ui-primary);
  overflow-wrap: anywhere;
}
.error {
  color: var(--ui-danger, #c04e44);
}
.notice {
  color: var(--ui-primary);
}
</style>
