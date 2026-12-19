import type { TravelActivityDto } from '@/stores/travel'
import type { TravelAutomationConfig } from '@/utils/travel-activity-window'
import { computed, onScopeDispose, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { isTravelActivityActive, travelPluginConfig, travelPluginDefaults } from '@/utils/travel-activity-window'

export type TravelPluginTab = 'config' | 'rules' | 'status' | 'help'
export interface TravelLog { ts?: number, time: string, msg: string, meta?: { event?: string, result?: string } }

export type TravelPluginConfig = TravelAutomationConfig & { travel_auto_wait_friend: boolean }
function pluginConfig(input: Partial<TravelAutomationConfig> & { travel_auto_wait_friend?: boolean }, nowSec: number): TravelPluginConfig {
  return { ...travelPluginConfig(input, nowSec), travel_auto_wait_friend: input.travel_auto_wait_friend === true }
}

function requestOptions(id: string, signal?: AbortSignal) {
  return { headers: { 'x-account-id': id }, timeout: 30000, skipErrorToast: true, signal }
}

/** 账号的开关、同游授权名单和消耗碎片的目标不能通过批量同步开启。 */
export function strategyForSync(config: TravelAutomationConfig) {
  const { travel_auto_strategy, travel_auto_start_trip, travel_auto_guard_swap, travel_auto_take_toy, travel_auto_prefer_owned_diamond_food, travel_auto_claim_letter, travel_auto_claim_pass, travel_auto_claim_card_rewards, travel_auto_claim_settle } = config
  return { travel_auto_strategy, travel_auto_start_trip, travel_auto_guard_swap, travel_auto_take_toy, travel_auto_prefer_owned_diamond_food, travel_auto_claim_letter, travel_auto_claim_pass, travel_auto_claim_card_rewards, travel_auto_claim_settle }
}

async function postConfig(id: string, automation: Partial<TravelAutomationConfig>) {
  const { data } = await api.post('/api/settings/save', { automation }, requestOptions(id))
  if (!data?.ok && !(data?.saved && data?.unconfirmed))
    throw new Error(getApiErrorMessage(data, '保存插件配置失败'))
  const saved = data?.data?.automation
  if (!saved || Object.keys(automation).some(key => !(key in saved)))
    throw new Error('服务端未返回完整的插件配置，请更新后端后重新读取')
  return { saved, pending: !!data.unconfirmed, stopped: !!data.stopped }
}

export function useTravelPlugin(initialId: string, clock: () => number, isRunning: (id: string) => boolean) {
  const accountId = ref(initialId)
  const tab = ref<TravelPluginTab>('config')
  const draft = ref<TravelPluginConfig>({ ...travelPluginDefaults(), travel_auto_wait_friend: false })
  const saved = ref<TravelPluginConfig | null>(null)
  const loading = ref(false)
  const saving = ref(false)
  const loadError = ref('')
  const feedback = ref('')
  const warning = ref(false)
  const snapshot = ref<TravelActivityDto | null>(null)
  const logs = ref<TravelLog[]>([])
  const logsError = ref('')
  const tripError = ref('')
  const refreshing = ref(false)
  const running = computed(() => isRunning(accountId.value))
  const offset = ref(0)
  const now = computed(() => clock() + offset.value)
  const active = computed(() => isTravelActivityActive(now.value))
  const dirty = computed(() => !!saved.value && JSON.stringify(saved.value) !== JSON.stringify(draft.value))
  const editable = computed(() => !!saved.value && active.value && !loading.value && !saving.value)
  let revision = 0
  let controller = new AbortController()
  let detailRevision = 0

  function revert() {
    if (saved.value)
      draft.value = pluginConfig(saved.value, now.value)
    feedback.value = ''
  }

  async function load() {
    const id = accountId.value
    const token = ++revision
    controller.abort()
    controller = new AbortController()
    saved.value = null
    draft.value = { ...travelPluginDefaults(), travel_auto_wait_friend: false }
    snapshot.value = null
    logs.value = []
    tripError.value = logsError.value = feedback.value = loadError.value = ''
    refreshing.value = false
    offset.value = 0
    loading.value = !!id
    if (!id)
      return
    try {
      const { data } = await api.get('/api/settings', requestOptions(id, controller.signal))
      if (token !== revision)
        return
      if (!data?.ok || typeof data.data?.automation?.travel_auto_enabled !== 'boolean')
        throw new Error(getApiErrorMessage(data, '当前服务端未返回宠物游历配置'))
      if (Number(data.data.serverTime) > 0)
        offset.value = Number(data.data.serverTime) - clock()
      saved.value = pluginConfig(data.data.automation, now.value)
      revert()
      void refresh()
    }
    catch (error) {
      if (token === revision)
        loadError.value = getApiErrorMessage(error, '读取插件配置失败')
    }
    finally {
      if (token === revision)
        loading.value = false
    }
  }

  // 独立读取账号日志，不改动概览页的筛选条件与实时日志缓存。
  async function refresh() {
    const id = accountId.value
    if (refreshing.value || !id || !saved.value || document.hidden || !active.value)
      return
    const token = revision
    const detail = ++detailRevision
    const current = () => token === revision && detail === detailRevision && id === accountId.value
    refreshing.value = true
    const opts = requestOptions(id, controller.signal)
    const withLogs = tab.value === 'status'
    const reads: Promise<void>[] = []
    if (running.value) {
      reads.push(api.get('/api/activity-center/travel', opts).then(({ data }) => {
        if (!current())
          return
        if (!data?.ok || !data.data?.invites || !data.data?.trip)
          throw new Error(getApiErrorMessage(data, '未返回有效旅行状态'))
        snapshot.value = data.data
        if (Number(data.data.serverTime) > 0)
          offset.value = Number(data.data.serverTime) - clock()
        tripError.value = ''
      }).catch((error) => {
        if (current())
          tripError.value = getApiErrorMessage(error, '读取同游好友和卡册失败')
      }))
    }
    if (withLogs) {
      reads.push(api.get('/api/logs', { ...opts, params: { event: '宠物旅行自动', limit: 60 } }).then(({ data }) => {
        if (!current())
          return
        if (!data?.ok || !Array.isArray(data.data))
          throw new Error(getApiErrorMessage(data, '日志读取失败'))
        logs.value = (data.data as TravelLog[]).filter(row => row?.meta?.event === '宠物旅行自动').sort((a, b) => Number(b.ts) - Number(a.ts))
        logsError.value = ''
      }).catch((error) => {
        if (current())
          logsError.value = getApiErrorMessage(error, '日志读取失败')
      }))
    }
    await Promise.all(reads)
    if (current()) {
      refreshing.value = false
      if (tab.value === 'status' && !withLogs)
        void refresh()
    }
  }

  async function save() {
    if (!editable.value || !dirty.value)
      return
    const id = accountId.value
    const token = revision
    saving.value = true
    feedback.value = ''
    try {
      const config = pluginConfig(draft.value, now.value)
      const result = await postConfig(id, config)
      if (token !== revision)
        return
      saved.value = pluginConfig(result.saved, now.value)
      revert()
      warning.value = result.pending || JSON.stringify(saved.value) !== JSON.stringify(config)
      feedback.value = result.pending
        ? '已保存，运行进程尚未确认应用。请稍后核对运行日志。'
        : warning.value
          ? '部分配置已被服务端调整，已显示实际保存值。'
          : result.stopped ? '已保存，账号启动后生效。' : '已保存，运行进程已应用策略。'
    }
    catch (error) {
      if (token === revision) {
        warning.value = true
        feedback.value = getApiErrorMessage(error, '保存失败，草稿已保留')
      }
    }
    finally {
      if (token === revision)
        saving.value = false
    }
  }

  async function sync(ids: string[]) {
    const failures: string[] = []
    if (!editable.value || !saved.value || dirty.value)
      return ids
    const token = revision
    const patch = strategyForSync(saved.value)
    saving.value = true
    feedback.value = ''
    try {
      const targets = [...new Set(ids)].filter(id => id && id !== accountId.value)
      for (const id of targets) {
        if (token !== revision || !active.value)
          break
        try {
          const result = await postConfig(id, patch)
          if (result.pending || Object.entries(patch).some(([key, value]) => result.saved[key] !== value))
            failures.push(id)
        }
        catch { failures.push(id) }
      }
      warning.value = failures.length > 0 || !active.value
      feedback.value = !active.value ? '活动已结束，已停止同步。' : warning.value ? `有 ${failures.length} 个账号同步失败或尚未确认，可单独核对。` : `已向 ${targets.length} 个账号同步出行策略。`
      return failures
    }
    finally { saving.value = false }
  }

  const onVisible = () => {
    if (!document.hidden && (tab.value === 'status' || !snapshot.value))
      void refresh()
  }
  watch(dirty, (changed) => {
    if (changed)
      feedback.value = ''
  })
  const interval = setInterval(() => {
    if (tab.value === 'status' && running.value)
      void refresh()
  }, 60000)
  document.addEventListener('visibilitychange', onVisible)
  watch(accountId, load, { immediate: true, flush: 'sync' })
  watch([running, active], ([ready, inWindow]) => {
    if (!ready || !inWindow) {
      detailRevision++
      refreshing.value = false
      snapshot.value = null
    }
    else { void refresh() }
  })
  watch(tab, (key) => {
    if (key === 'status')
      void refresh()
  })
  onScopeDispose(() => {
    revision++
    controller.abort()
    clearInterval(interval)
    document.removeEventListener('visibilitychange', onVisible)
  })
  return { accountId, tab, draft, saved, active, running, loading, saving, dirty, editable, now, loadError, feedback, warning, tripError, logsError, snapshot, logs, refreshing, refresh, load, save, revert, sync }
}
