<script setup lang="ts">
import type { GiftCodeRecord, GiftCodeStatus } from '@/utils/gift-code'
import { NButton } from 'naive-ui/es/button'
import { NInput } from 'naive-ui/es/input'
import { NModal } from 'naive-ui/es/modal'
import { storeToRefs } from 'pinia'
import { computed, onUnmounted, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { useAccountStore } from '@/stores/account'
import { createGiftCodeController, GIFT_CODE_PRESETS, giftCodeAccountHint } from '@/utils/gift-code'

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true })
const accountStore = useAccountStore()
const { currentAccountId } = storeToRefs(accountStore)
const session = createGiftCodeController({
  post: (url, body, options) => api.post(url, body, options as any),
  errorMessage: getApiErrorMessage,
})
const { state } = session
const retry = ref<{ accountId: string, code: string } | null>(null)
const accountId = computed(() => String(currentAccountId.value || ''))
const running = computed(() => accountStore.currentAccount?.running === true)
const accountHint = computed(() => giftCodeAccountHint(accountId.value, running.value))
const draft = computed({ get: () => session.currentAccount()?.draft || '', set: session.setCode })
const history = computed(() => session.currentAccount()?.history || [])
const latest = computed(() => history.value[0] || null)
const confirmedCode = computed(() => history.value.some(record => record.code === draft.value.trim() && record.status === 'confirmed'))
const canSubmit = computed(() => !!accountId.value && running.value && !state.busy && !!draft.value.trim() && !confirmedCode.value)
const statusLabels: Record<GiftCodeStatus, string> = { submitting: '确认中', confirmed: '已成功', unconfirmed: '待确认', failed: '失败' }
const statusIcons: Record<GiftCodeStatus, string> = {
  submitting: 'i-svg-spinners-ring-resize',
  confirmed: 'i-carbon-checkmark-filled',
  unconfirmed: 'i-carbon-time',
  failed: 'i-carbon-warning-filled',
}
const statusTitles: Record<GiftCodeStatus, string> = {
  submitting: '正在等待奖励邮件',
  confirmed: '兑换成功 · 奖励邮件已确认',
  unconfirmed: '兑换结果待确认',
  failed: '兑换失败',
}

watch([() => props.active, accountId, running], ([active, id, isRunning]) => {
  retry.value = null
  if (active) {
    session.activate(id, isRunning)
  }
  else {
    session.selectAccount(id, isRunning)
    session.close()
  }
}, { immediate: true, flush: 'sync' })
onUnmounted(session.close)

function presetStatus(code: string) {
  return history.value.find(record => record.code === code && record.status === 'confirmed')?.status || session.latestForCode(code)?.status
}
function formatTime(value?: string | number) {
  if (value === undefined || value === '')
    return '时间未知'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? '时间未知'
    : date.toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      })
}
function confirmationLabel(record: GiftCodeRecord) {
  return record.confirmationSource === 'notification' ? '奖励邮件通知' : record.confirmationSource === 'mailbox' ? '邮箱查询' : '奖励邮件'
}
function requestSubmit() {
  if (!canSubmit.value)
    return
  const code = draft.value.trim()
  if (history.value.some(record => record.code === code && record.status === 'unconfirmed')) {
    retry.value = { accountId: accountId.value, code }
    return
  }
  void session.submit()
}
function confirmRetry() {
  const requested = retry.value
  retry.value = null
  if (requested?.accountId === accountId.value && requested.code === draft.value.trim())
    void session.submit(true)
}
</script>

<template>
  <div class="redeem-layout">
    <section class="redeem-panel" aria-labelledby="gift-code-heading">
      <header class="redeem-heading">
        <span class="redeem-heading__icon"><span class="i-carbon-gift" aria-hidden="true" /></span>
        <div>
          <span class="overline">农场福利</span>
          <h2 id="gift-code-heading">
            口令兑换
          </h2>
          <p>提交口令，核对奖励邮件。</p>
        </div>
        <span class="mail-badge"><span class="i-carbon-email" aria-hidden="true" /> 邮件确认</span>
      </header>

      <div v-if="accountHint" class="account-hint" role="status">
        <span class="i-carbon-information" aria-hidden="true" />
        <span>{{ accountHint }}</span>
      </div>

      <section class="quick-picks" aria-labelledby="quick-code-heading">
        <div class="field-heading">
          <h3 id="quick-code-heading">
            快速选择
          </h3>
          <span>点击填入</span>
        </div>
        <div class="quick-picks__grid">
          <button
            v-for="code in GIFT_CODE_PRESETS"
            :key="code"
            type="button"
            class="code-pick"
            :class="{ 'is-selected': draft.trim() === code }"
            :aria-pressed="draft.trim() === code"
            :disabled="state.busy || !accountId"
            @click="session.setCode(code)"
          >
            <span class="code-pick__code">{{ code }}</span>
            <span v-if="presetStatus(code)" class="status-pill" :class="`is-${presetStatus(code)}`">{{ statusLabels[presetStatus(code)!] }}</span>
            <span v-else class="code-pick__add i-carbon-add" aria-hidden="true" />
          </button>
        </div>
        <p class="field-note">
          口令有效性以服务端结果为准。
        </p>
      </section>

      <form class="redeem-form" :aria-busy="state.busy" @submit.prevent="requestSubmit">
        <label for="gift-code-input">兑换口令</label>
        <NInput
          id="gift-code-input"
          v-model:value="draft"
          size="large"
          clearable
          :disabled="state.busy || !accountId"
          :input-props="{ autocomplete: 'off', spellcheck: false }"
          placeholder="选择快速口令，或输入自定义口令"
        />
        <p class="field-note">
          保留口令原有大小写，仅去除首尾空格。
        </p>
        <p v-if="state.validationError" class="validation-error" role="alert">
          {{ state.validationError }}
        </p>
        <div class="submit-row">
          <span><span class="i-carbon-email-new" aria-hidden="true" /> 奖励发至当前账号游戏邮箱</span>
          <NButton attr-type="submit" type="primary" :loading="state.busy" :disabled="!canSubmit">
            <template #icon>
              <span :class="confirmedCode ? 'i-carbon-checkmark' : 'i-carbon-send'" />
            </template>
            {{ state.busy ? '提交并确认中' : confirmedCode ? '该口令已确认' : '提交兑换' }}
          </NButton>
        </div>
      </form>

      <section v-if="latest" class="redeem-result" :class="`is-${latest.status}`" role="status" aria-live="polite" aria-atomic="true">
        <span class="redeem-result__icon" :class="statusIcons[latest.status]" aria-hidden="true" />
        <div class="redeem-result__body">
          <strong>{{ statusTitles[latest.status] }}</strong>
          <span class="redeem-result__code">{{ latest.code }}</span>
          <p>{{ latest.message }}</p>
          <div v-if="latest.status === 'confirmed' && latest.mail" class="confirmed-mail">
            <span class="i-carbon-email" aria-hidden="true" />
            <div><strong>{{ latest.mail.title }}</strong><small>{{ confirmationLabel(latest) }} · {{ formatTime(latest.mail.sentAt) }}</small></div>
          </div>
          <small v-if="latest.status === 'submitting'">邮件确认可能需要数十秒，请保持页面打开。</small>
          <small v-else-if="latest.status === 'unconfirmed'">本页不会自动重试；重新提交前请先核对游戏邮箱。</small>
        </div>
      </section>
      <p class="mail-footnote">
        <span class="i-carbon-information" aria-hidden="true" /> 成功表示奖励邮件已确认；本页不自动领取附件。
      </p>
    </section>

    <aside class="history-panel" aria-labelledby="gift-code-history-heading">
      <header class="history-heading">
        <div>
          <span class="overline">当前账号</span><h2 id="gift-code-history-heading">
            兑换记录
          </h2>
        </div>
        <span class="history-count">{{ history.length }}</span>
      </header>
      <p class="history-note">
        仅保留本次页面会话最近 20 条，随账号独立展示。
      </p>
      <ol v-if="history.length" class="history-list">
        <li v-for="record in history" :key="record.id" class="history-record">
          <div class="history-record__top">
            <span class="status-pill" :class="`is-${record.status}`">{{ statusLabels[record.status] }}</span><time>{{ formatTime(record.startedAt) }}</time>
          </div>
          <strong>{{ record.code }}</strong>
          <p>{{ record.message }}</p>
          <span v-if="record.status === 'confirmed' && record.mail" class="history-record__mail"><span class="i-carbon-email" aria-hidden="true" /> {{ record.mail.title }}</span>
        </li>
      </ol>
      <div v-else class="history-empty">
        <span class="i-carbon-receipt" aria-hidden="true" /><strong>还没有兑换记录</strong><span>本账号的提交结果会显示在这里。</span>
      </div>
    </aside>

    <NModal
      :show="!!retry"
      preset="dialog"
      title="确认重新提交"
      :content="`口令“${retry?.code || ''}”已有待确认记录，服务端可能已完成兑换。确认已经核对游戏邮箱，仍要重新提交吗？`"
      positive-text="已核对，重新提交"
      negative-text="返回核对"
      @positive-click="confirmRetry"
      @negative-click="retry = null"
      @close="retry = null"
      @update:show="value => { if (!value) retry = null }"
    />
  </div>
</template>

<style scoped>
.redeem-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(270px, 0.8fr);
  align-items: start;
  gap: 18px;
}
.redeem-panel,
.history-panel {
  min-width: 0;
  padding: 24px;
  border: 1px solid var(--ui-border);
  border-radius: 20px;
  background: var(--ui-surface);
  box-shadow: var(--ui-shadow-sm);
}
.redeem-heading {
  display: flex;
  align-items: center;
  gap: 13px;
}
.redeem-heading > div {
  flex: 1;
  min-width: 0;
}
.redeem-heading__icon {
  display: grid;
  flex: none;
  width: 48px;
  height: 48px;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--ui-primary) 14%, transparent);
  border-radius: 15px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 24px;
}
.overline {
  color: var(--ui-subtle);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.1em;
}
.redeem-heading h2,
.history-heading h2 {
  margin: 2px 0 0;
  color: var(--ui-ink);
  font-size: 20px;
  font-weight: 750;
}
.redeem-heading p {
  margin: 4px 0 0;
  color: var(--ui-muted);
  font-size: 13px;
}
.mail-badge {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 5px;
  padding: 5px 9px;
  border-radius: 7px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 11px;
}
.account-hint {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 20px;
  padding: 11px 13px;
  border-radius: 10px;
  background: var(--ui-warning-soft);
  color: var(--ui-warning);
  font-size: 13px;
}
.account-hint > span:first-child {
  flex: none;
  margin-top: 2px;
  font-size: 16px;
}
.quick-picks {
  margin-top: 26px;
}
.field-heading,
.history-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.field-heading h3 {
  margin: 0;
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: 700;
}
.field-heading > span {
  color: var(--ui-subtle);
  font-size: 11px;
}
.quick-picks__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
  margin-top: 10px;
}
.code-pick {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 9px;
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 11px;
  background: var(--ui-surface-soft);
  color: var(--ui-ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    background 140ms,
    border-color 140ms;
}
.code-pick:last-child {
  grid-column: 1 / -1;
}
.code-pick:hover:not(:disabled),
.code-pick.is-selected {
  border-color: color-mix(in srgb, var(--ui-primary) 55%, transparent);
  background: var(--ui-primary-soft);
}
.code-pick:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 3px;
}
.code-pick:disabled {
  cursor: default;
  opacity: 0.55;
}
.code-pick__code {
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 12px;
  font-weight: 650;
  line-height: 1.5;
}
.code-pick__add {
  flex: none;
  color: var(--ui-subtle);
  font-size: 15px;
}
.field-note {
  margin: 8px 0 0;
  color: var(--ui-subtle);
  font-size: 11px;
  line-height: 1.6;
}
.redeem-form {
  margin-top: 23px;
}
.redeem-form > label {
  display: block;
  margin-bottom: 9px;
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: 700;
}
.redeem-form :deep(input) {
  font-size: 16px;
}
.submit-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  margin-top: 18px;
}
.submit-row > span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--ui-muted);
  font-size: 11px;
}
.submit-row > :deep(.n-button) {
  flex: none;
}
.validation-error {
  margin: 10px 0 0;
  color: var(--ui-danger);
  font-size: 12px;
  overflow-wrap: anywhere;
}
.redeem-result {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  margin-top: 23px;
  padding: 16px;
  border: 1px solid color-mix(in srgb, var(--result-color) 25%, transparent);
  border-radius: 13px;
  background: var(--result-bg);
}
.is-submitting {
  --result-color: var(--ui-blue);
  --result-bg: var(--ui-blue-soft);
}
.is-confirmed {
  --result-color: var(--ui-primary);
  --result-bg: var(--ui-primary-soft);
}
.is-unconfirmed {
  --result-color: var(--ui-warning);
  --result-bg: var(--ui-warning-soft);
}
.is-failed {
  --result-color: var(--ui-danger);
  --result-bg: var(--ui-danger-soft);
}
.redeem-result__icon {
  flex: none;
  margin-top: 2px;
  color: var(--result-color);
  font-size: 21px;
}
.redeem-result__body {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  overflow-wrap: anywhere;
}
.redeem-result__body > strong {
  color: var(--result-color);
  font-size: 14px;
}
.redeem-result__code {
  color: var(--ui-ink);
  font-size: 12px;
  font-weight: 650;
}
.redeem-result__body p {
  margin: 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.7;
}
.redeem-result__body > small {
  color: var(--ui-muted);
  font-size: 11px;
  line-height: 1.6;
}
.confirmed-mail {
  display: flex;
  width: 100%;
  align-items: flex-start;
  gap: 8px;
  box-sizing: border-box;
  margin-top: 4px;
  padding-top: 10px;
  border-top: 1px solid color-mix(in srgb, var(--ui-primary) 18%, transparent);
  color: var(--ui-primary);
}
.confirmed-mail > span {
  flex: none;
  margin-top: 3px;
  font-size: 16px;
}
.confirmed-mail > div {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
}
.confirmed-mail strong {
  color: var(--ui-ink);
  font-size: 12px;
}
.confirmed-mail small {
  color: var(--ui-muted);
  font-size: 11px;
}
.mail-footnote {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 16px 0 0;
  color: var(--ui-subtle);
  font-size: 11px;
  line-height: 1.6;
}
.mail-footnote > span {
  flex: none;
  margin-top: 2px;
  font-size: 14px;
}
.history-panel {
  padding: 21px;
}
.history-heading h2 {
  font-size: 16px;
}
.history-count {
  display: grid;
  flex: none;
  min-width: 27px;
  height: 27px;
  box-sizing: border-box;
  padding: 0 7px;
  place-items: center;
  border-radius: 8px;
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.history-note {
  margin: 10px 0 0;
  color: var(--ui-subtle);
  font-size: 11px;
  line-height: 1.6;
}
.history-list {
  max-height: 660px;
  margin: 16px 0 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
  scrollbar-width: thin;
}
.history-record {
  padding: 15px 0;
  border-top: 1px solid var(--ui-border);
  overflow-wrap: anywhere;
}
.history-record__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
.status-pill {
  display: inline-flex;
  flex: none;
  align-items: center;
  padding: 3px 7px;
  border-radius: 6px;
  background: var(--result-bg);
  color: var(--result-color);
  font-size: 10px;
  font-weight: 650;
  white-space: nowrap;
}
.history-record time {
  color: var(--ui-subtle);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.history-record > strong {
  color: var(--ui-ink);
  font-size: 12px;
  font-weight: 650;
}
.history-record p {
  margin: 5px 0 0;
  color: var(--ui-muted);
  font-size: 11px;
  line-height: 1.65;
}
.history-record__mail {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-top: 8px;
  color: var(--ui-primary);
  font-size: 11px;
}
.history-empty {
  display: flex;
  align-items: center;
  flex-direction: column;
  gap: 8px;
  padding: 36px 8px 25px;
  color: var(--ui-subtle);
  text-align: center;
}
.history-empty > span:first-child {
  margin-bottom: 4px;
  font-size: 32px;
  opacity: 0.6;
}
.history-empty strong {
  color: var(--ui-muted);
  font-size: 13px;
  font-weight: 600;
}
.history-empty > span:last-child {
  font-size: 11px;
}
@media (max-width: 1000px) {
  .redeem-layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .history-list {
    max-height: 440px;
  }
}
@media (max-width: 600px) {
  .redeem-panel,
  .history-panel {
    padding: 18px;
    border-radius: 16px;
  }
  .redeem-heading {
    gap: 10px;
    flex-wrap: wrap;
  }
  .redeem-heading__icon {
    width: 42px;
    height: 42px;
    border-radius: 13px;
    font-size: 21px;
  }
  .redeem-heading h2 {
    font-size: 18px;
  }
  .mail-badge {
    margin-left: auto;
    font-size: 10px;
  }
  .quick-picks {
    margin-top: 22px;
  }
  .quick-picks__grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .code-pick:last-child {
    grid-column: auto;
  }
  .code-pick {
    padding: 11px 12px;
  }
  .submit-row {
    align-items: stretch;
    flex-direction: column;
    gap: 12px;
  }
  .submit-row :deep(.n-button) {
    width: 100%;
  }
  .history-record time {
    font-size: 10px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .code-pick {
    transition: none;
  }
}
</style>
