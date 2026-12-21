<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { NInputNumber } from 'naive-ui/es/input-number'
import { NModal } from 'naive-ui/es/modal'
import { NSelect } from 'naive-ui/es/select'
import { computed, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { useUnsavedEditGuard } from '@/composables/useUnsavedEditGuard'
import { useAccountStore } from '@/stores/account'
import { QINGMEI_BEGIN_SEC, QINGMEI_DAILY_END_SEC, QINGMEI_MAX_MIN_FRUIT } from '@/utils/qingmei-activity-window'
import TravelOption from './TravelOption.vue'
import { useQingMeiPlugin } from './useQingMeiPlugin'

const props = defineProps<{ nowSec: number, period: string }>()
const emit = defineEmits<{ close: [] }>()
const accounts = useAccountStore()
const options = computed(() => accounts.accounts.map(item => ({
  label: `${item.name || item.nick || item.id}（${item.running ? '运行中' : '未运行'}）`,
  value: String(item.id),
})))
const { accountId, now, active, daily, draft, saved, dirty, editable, loading, saving, error, feedback, load, revert, save } = useQingMeiPlugin(String(accounts.currentAccountId || ''), () => props.nowSec)
const seedEnd = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23' }).format(QINGMEI_DAILY_END_SEC * 1000)
useUnsavedEditGuard(dirty)
function canLeave() {
  return !saving.value && (!dirty.value || window.confirm('琼酿配置尚未保存，确定放弃修改？'))
}
onBeforeRouteLeave(canLeave)
function close() {
  if (canLeave())
    emit('close')
}
function chooseAccount(id: string) {
  if (id !== accountId.value && canLeave())
    accountId.value = id
}
watch(options, (items) => {
  if (accountId.value && !items.some(item => item.value === accountId.value))
    accountId.value = ''
})
</script>

<template>
  <NModal :show="true" :mask-closable="false" @update:show="value => !value && close()">
    <section class="qingmei-plugin" role="dialog" aria-modal="true" aria-label="琼酿换万金插件">
      <header>
        <h2>琼酿换万金</h2>
        <NButton quaternary circle :disabled="saving" aria-label="关闭插件" @click="close">
          <template #icon>
            <span class="i-carbon-close" />
          </template>
        </NButton>
      </header>
      <p>活动时间（北京时间） · {{ period }}</p>
      <NSelect :value="accountId || null" :options="options" :disabled="saving || !active" filterable placeholder="选择农场账号" aria-label="插件账号" @update:value="chooseAccount" />
      <p v-if="!active" role="status">
        {{ now < QINGMEI_BEGIN_SEC ? '活动尚未开始' : '活动已结束' }}
      </p>
      <p v-else-if="!accountId">请选择账号，配置仅对所选账号生效。</p>
      <p v-else-if="loading" role="status">正在读取插件配置…</p>
      <template v-else>
        <template v-if="saved">
          <template v-if="daily">
            <h3>每日种子 · 截至 {{ seedEnd }}</h3>
            <TravelOption v-model="draft.qingmei_auto_claim_seed" :disabled="!editable" label="每日自动领取黑布林种子" />
            <TravelOption v-model="draft.qingmei_auto_buy_coupon_seed" :disabled="!editable" label="每日自动购买点券种子礼包" />
            <p>每天最多自动购买 1 份，仅购买 60 点券的 12 粒种子礼包，不使用钻石。</p>
          </template>
          <p v-else>每日领种和点券礼包已结束，仍可使用库存酿造。</p>
          <h3>黑布林酿造</h3>
          <TravelOption v-model="draft.qingmei_auto_brew" :disabled="!editable" label="自动酿造并分享结算" />
          <label>
            自动开酿数量（个，默认 300）
            <NInputNumber v-model:value="draft.qingmei_auto_brew_min_fruit" :min="1" :max="QINGMEI_MAX_MIN_FRUIT" :precision="0" :disabled="!editable" button-placement="both" aria-label="自动开酿数量" />
          </label>
          <p>未锁定的黑布林达到设定数量后，自动投入全部可用果实。已开始的批次不受门槛限制，满 3 轮后分享，按 1.5 倍结算。</p>
        </template>
        <p v-if="error" role="alert">{{ error }}</p>
        <p v-else-if="feedback && !dirty" role="status">{{ feedback }}</p>
        <footer>
          <NButton v-if="!saved" @click="load">重新读取</NButton>
          <template v-else>
            <NButton :disabled="!editable || !dirty" @click="revert">撤销修改</NButton>
            <NButton type="primary" :disabled="!editable || !dirty" :loading="saving" @click="save">保存当前账号</NButton>
          </template>
        </footer>
      </template>
    </section>
  </NModal>
</template>

<style scoped>
.qingmei-plugin {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  width: min(560px, calc(100vw - 24px));
  max-height: calc(100dvh - 32px);
  overflow: auto;
  padding: clamp(14px, 4vw, 24px);
  color: var(--ui-ink);
  background: var(--ui-surface-solid, var(--ui-surface));
  border: 1px solid var(--ui-border);
  border-radius: 16px;
  box-shadow: var(--ui-shadow-lg);
  font-size: 13px;
}
header, footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
footer {
  justify-content: flex-end;
  padding-top: 14px;
  border-top: 1px solid var(--ui-border);
}
h2, h3, p { margin: 0; }
h2 { font-size: 17px; font-weight: 750; }
h3 { font-size: 14px; font-weight: 700; }
p { color: var(--ui-muted); }
[role='alert'] { color: var(--ui-danger, #d14343); }
</style>
