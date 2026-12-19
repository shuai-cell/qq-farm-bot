<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onMounted, onUnmounted } from 'vue'
import { qingMeiActive } from '@/utils/qingmei-activity-window'
import ActivityHeader from '@/components/activity/ActivityHeader.vue'
import ActivityShell from '@/components/activity/ActivityShell.vue'
import { QingMeiBrewTab } from '@/components/activity/gameplays/qingmei'
import { useAccountStore } from '@/stores/account'
import { useActivityCenterStore } from '@/stores/activity-center'
import { useActivityClock } from './useActivityClock'

const emit = defineEmits<{ back: [] }>()
const accountStore = useAccountStore()
const activityStore = useActivityCenterStore()
const { currentAccountId } = storeToRefs(accountStore)
const { qingMei, loading, error, actionError, notice, pendingActions } = storeToRefs(activityStore)
const { remaining } = useActivityClock()
const remainingText = remaining(computed(() => qingMei.value?.endTime))

function accountId() {
  return String(currentAccountId.value || '')
}
function refreshActivity() {
  if (!accountId() || loading.value || Object.values(pendingActions.value).some(Boolean))
    return
  return activityStore.loadDetails(accountId(), 'qingmei')
}

function syncBrew() {
  const now = Date.now() + activityStore.serverClockOffset
  const activity = qingMei.value
  if (document.visibilityState !== 'visible' || !accountStore.currentAccount?.running
    || activity?.activityId !== '2026121702' || !qingMeiActive(Math.floor(now / 1000))
    || (activity.endTime && now >= activity.endTime + 1000))
    return
  void refreshActivity()
}
let timer: number | undefined
onMounted(() => {
  timer = window.setInterval(syncBrew, 60_000)
  document.addEventListener('visibilitychange', syncBrew)
})
onUnmounted(() => {
  window.clearInterval(timer)
  document.removeEventListener('visibilitychange', syncBrew)
})
</script>

<template>
  <ActivityShell theme="day">
    <div class="activity-center">
      <ActivityHeader
        :title="qingMei?.title || '琼酿换万金'"
        :remaining="remainingText"
        :balance="qingMei?.balanceKnown ? (qingMei.balance || '0') : '--'"
        :currency-image="qingMei?.ingredient.image"
        :currency-name="qingMei?.ingredient.name || qingMei?.ingredientName || '黑布林'"
        :loading="loading"
        show-refresh
        @back="emit('back')"
        @refresh="refreshActivity"
      />
      <div v-if="!currentAccountId" class="activity-state detail-state">
        <strong>请先选择账号</strong><span>活动数据按当前账号加载</span>
      </div>
      <div v-else-if="loading && !qingMei" class="activity-state detail-state">
        <div class="activity-spinner" /><strong>正在加载琼酿换万金活动</strong>
      </div>
      <template v-else>
        <div v-if="error || actionError || notice" class="activity-message" :class="{ success: notice && !error && !actionError }" role="status">
          <span>{{ actionError || error || notice }}</span><button v-if="error" type="button" :disabled="loading" @click="refreshActivity">
            重试
          </button>
        </div>
        <main class="activity-content gameplay-content">
          <QingMeiBrewTab
            :activity="qingMei"
            :read-only="qingMei?.readOnly"
            :pending-seed="pendingActions.claimQingMeiSeed"
            :pending-start="pendingActions.startQingMeiBrew"
            :pending-continue="pendingActions.continueQingMeiBrew"
            :pending-sell="pendingActions.settleQingMeiBrew"
            @claim-seed="qingMei?.readOnly ? undefined : activityStore.claimQingMeiDailySeed(accountId())"
            @start="qingMei?.readOnly ? undefined : activityStore.startQingMeiBrew(accountId(), $event)"
            @continue="qingMei?.readOnly ? undefined : activityStore.continueQingMeiBrew(accountId())"
            @settle="qingMei?.readOnly ? undefined : activityStore.settleQingMeiBrew(accountId())"
          />
        </main>
      </template>
    </div>
  </ActivityShell>
</template>
