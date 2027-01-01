<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { NSwitch } from 'naive-ui/es/switch'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useAccountStore } from '@/stores/account'
import { useSnowShareAutomationStore } from '@/stores/snow-share-automation'
import { useUserStore } from '@/stores/user'
import { snowActive, snowEnd, snowPeriod, validWindow } from '@/utils/snow-share'

const accounts = useAccountStore()
const user = useUserStore()
const automation = useSnowShareAutomationStore()
const now = ref(Date.now())
const active = computed(() => snowActive(now.value))
const draft = ref({ enabled: false, helperAccountId: '', start: '09:00', end: '12:00', url: '' })
const loaded = ref(false)
const feedback = ref('')
const helpers = computed(() => accounts.accounts.filter(item => String(item.id) !== accounts.currentAccountId && (item.platform || 'qq') === 'qq'))
const missingHelper = computed(() => !!draft.value.helperAccountId && !helpers.value.some(item => String(item.id) === draft.value.helperAccountId))
const busy = computed(() => automation.loading || automation.saving)
const problem = computed(() => {
  if (!validWindow(draft.value))
    return '结束时间必须晚于开始时间，使用北京时间。'
  if (draft.value.enabled && (!draft.value.helperAccountId || missingHelper.value))
    return '请选择不同于当前 A 账号的 B 账号。'
  if (draft.value.enabled && !draft.value.url && !automation.state?.config.hasLink)
    return '请填写当前 A 账号的完整雪乡分享链接或 query 参数。'
  return ''
})
let disposed = false
let timer: ReturnType<typeof setTimeout> | undefined
let selectionVersion = 0

function applySaved() {
  const config = automation.state?.config
  if (!config)
    return
  draft.value = { enabled: config.enabled, helperAccountId: config.helperAccountId || (helpers.value.length === 1 ? String(helpers.value[0]!.id) : ''), start: config.start, end: config.end, url: '' }
  loaded.value = true
}

async function loadSelection() {
  const sequence = ++selectionVersion
  loaded.value = false
  feedback.value = ''
  draft.value = { enabled: false, helperAccountId: '', start: '09:00', end: '12:00', url: '' }
  automation.reset(accounts.currentAccountId)
  if (user.isAdmin && accounts.currentAccountId && active.value && await automation.load(accounts.currentAccountId) && !disposed && sequence === selectionVersion)
    applySaved()
}

async function save() {
  if (busy.value || problem.value || !loaded.value)
    return
  const id = accounts.currentAccountId
  const sequence = selectionVersion
  if (await automation.save(id, { ...draft.value }) && !disposed && sequence === selectionVersion) {
    applySaved()
    feedback.value = '已保存到服务端；关闭页面后仍按时执行，不会自动切换其他 B 账号。'
  }
}

async function refresh() {
  if (!disposed && !document.hidden && user.isAdmin && accounts.currentAccountId && active.value && !busy.value) {
    const ok = await automation.load(accounts.currentAccountId)
    if (ok && !loaded.value && !disposed)
      applySaved()
  }
}

async function check() {
  now.value = Date.now()
  await refresh()
  if (!disposed && now.value < snowEnd)
    timer = setTimeout(check, Math.min(10000, snowEnd - now.value))
}

watch(() => accounts.currentAccountId, loadSelection, { immediate: true })
useEventListener(document, 'visibilitychange', () => {
  void refresh()
})
timer = setTimeout(check, 10000)
onBeforeUnmount(() => {
  disposed = true
  selectionVersion++
  clearTimeout(timer)
  draft.value.url = ''
})
</script>

<template>
  <section v-if="user.isAdmin && active && accounts.currentAccountId" class="min-w-0 border farm-card rounded-2xl p-4 space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 class="font-bold">
        雪乡分享有礼 · 后台自动任务
      </h2>
      <NSwitch v-model:value="draft.enabled" :disabled="!loaded || busy" aria-label="自动上报雪乡分享并由 B 点击" />
    </div>
    <p class="text-xs opacity-70">
      A：{{ accounts.currentAccount?.name || accounts.currentAccountId }}。每日自动上报分享，由指定 B 上报点击；资格以商城确认为准，奖励仍手动领取。
    </p>
    <label class="block text-sm">点击账号 B
      <select v-model="draft.helperAccountId" :disabled="!loaded || busy || automation.state?.running" class="mt-1 w-full border rounded bg-transparent p-2">
        <option value="">请选择 B 账号</option>
        <option v-if="missingHelper" :value="draft.helperAccountId" disabled>原 B 账号已不可用，请重新选择</option>
        <option v-for="helper in helpers" :key="helper.id" :value="String(helper.id)">{{ helper.name || helper.id }} · {{ helper.id }}{{ helper.running ? '' : '（未运行）' }}</option>
      </select>
    </label>
    <div class="grid grid-cols-2 gap-3">
      <label class="text-sm">开始（北京时间）<input v-model="draft.start" :disabled="!loaded || busy" type="time" class="mt-1 w-full border rounded bg-transparent p-2"></label>
      <label class="text-sm">结束（北京时间）<input v-model="draft.end" :disabled="!loaded || busy" type="time" class="mt-1 w-full border rounded bg-transparent p-2"></label>
    </div>
    <label class="block text-sm">A 的完整分享链接 / ?uid=… 参数
      <input v-model.trim="draft.url" :disabled="!loaded || busy || automation.state?.running" type="password" autocomplete="off" spellcheck="false" maxlength="4096" :placeholder="automation.state?.config.hasLink ? '已保存，留空继续复用原链接' : '需包含 uid、openid、share_source、doc_id、share_key、swt'" class="mt-1 w-full border rounded bg-transparent p-2">
    </label>
    <p class="text-xs opacity-70">
      链接保存到服务端，不回显敏感参数。A、B 必须在线且为不同游戏身份；B 离线时跳过，不自动启动或改选账号。每天最多发起一轮，结果不明时不盲目重发。
    </p>
    <p v-if="problem || automation.error" role="alert" class="break-words text-sm text-red-600">
      {{ problem || automation.error }}
    </p>
    <p v-if="feedback" role="status" class="text-sm">
      {{ feedback }}
    </p>
    <p role="status" class="break-words text-sm">
      {{ automation.state?.running ? '自动分享流程执行中…' : automation.state?.lastAttempt ? `${automation.state.lastAttempt.day} · ${automation.state.lastAttempt.message}` : loaded ? '尚无执行记录' : '正在加载自动分享设置…' }}
    </p>
    <div class="flex flex-wrap gap-2">
      <NButton type="primary" :loading="automation.saving" :disabled="!loaded || busy || !!problem || (automation.state?.running && draft.enabled)" @click="save">
        保存自动任务
      </NButton>
      <NButton :disabled="!loaded || busy || !automation.state?.config.enabled || automation.state?.running" @click="automation.run(accounts.currentAccountId)">
        立即执行已保存任务
      </NButton>
      <NButton :disabled="busy" @click="refresh">
        刷新结果
      </NButton>
    </div>
    <p class="text-xs opacity-70">
      活动时间（北京时间）：{{ snowPeriod }}
    </p>
  </section>
</template>
