import { computed, onScopeDispose, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { brewMinFruit, QINGMEI_DAILY_END_SEC, QINGMEI_SWITCHES, qingMeiActive, qingMeiConfig } from '@/utils/qingmei-activity-window'

export function useQingMeiPlugin(initialId: string, clock: () => number) {
  const accountId = ref(initialId)
  const offset = ref(0)
  const now = computed(() => clock() + offset.value)
  const active = computed(() => qingMeiActive(now.value))
  const daily = computed(() => qingMeiActive(now.value, QINGMEI_DAILY_END_SEC))
  const saved = ref<ReturnType<typeof qingMeiConfig> | null>(null)
  const draft = ref(qingMeiConfig({}, now.value))
  const loading = ref(false)
  const saving = ref(false)
  const error = ref('')
  const feedback = ref('')
  const editable = computed(() => active.value && !!saved.value && !loading.value && !saving.value)
  const keys = [...QINGMEI_SWITCHES, 'qingmei_auto_brew_min_fruit'] as const
  const changed = computed(() => keys.filter(key => saved.value && draft.value[key] !== saved.value[key]))
  const dirty = computed(() => changed.value.length > 0)
  let request: AbortController | undefined

  function revert() {
    draft.value = qingMeiConfig(saved.value || {}, now.value)
    error.value = feedback.value = ''
  }

  watch([active, daily], () => {
    draft.value = qingMeiConfig(draft.value, now.value)
    if (saved.value)
      saved.value = qingMeiConfig(saved.value, now.value)
  }, { flush: 'sync' })

  function apply(data: any) {
    const values = data?.automation
    if (!values || QINGMEI_SWITCHES.some(key => typeof values[key] !== 'boolean')
      || brewMinFruit(values.qingmei_auto_brew_min_fruit) !== values.qingmei_auto_brew_min_fruit)
      throw new Error('服务端未返回完整的琼酿配置，请更新后端后重新读取。')
    if (Number.isFinite(data.serverTime) && data.serverTime > 0)
      offset.value = Math.floor(data.serverTime) - clock()
    saved.value = qingMeiConfig(values, now.value)
    revert()
  }

  async function load() {
    request?.abort()
    request = new AbortController()
    const { signal } = request
    const id = accountId.value
    saved.value = null
    saving.value = false
    loading.value = !!id
    revert()
    if (!id)
      return
    try {
      const { data } = await api.get('/api/settings', { headers: { 'x-account-id': id }, signal, skipErrorToast: true } as any)
      if (signal.aborted)
        return
      if (!data?.ok)
        throw new Error(getApiErrorMessage(data, '读取插件配置失败'))
      apply(data.data)
    }
    catch (e) {
      if (!signal.aborted)
        error.value = getApiErrorMessage(e, '读取插件配置失败')
    }
    finally {
      if (!signal.aborted)
        loading.value = false
    }
  }

  async function save() {
    const id = accountId.value
    const signal = request?.signal
    if (!editable.value || !dirty.value || !id || !signal || signal.aborted)
      return
    const amount = draft.value.qingmei_auto_brew_min_fruit
    if (brewMinFruit(amount) !== amount) {
      error.value = '请输入有效的黑布林数量（正整数）。'
      return
    }
    const automation = Object.fromEntries(changed.value.map(key => [key, draft.value[key]]))
    saving.value = true
    error.value = feedback.value = ''
    try {
      const options = { headers: { 'x-account-id': id }, signal, skipErrorToast: true, timeout: 30000 }
      const { data } = await api.post('/api/settings/save', { automation }, options)
      if (signal.aborted)
        return
      if (!data?.ok && !(data?.saved && data?.unconfirmed))
        throw new Error(getApiErrorMessage(data, '保存插件配置失败'))
      apply(data.data)
      if (Object.entries(automation).some(([key, value]) => data.data.automation[key] !== value))
        error.value = '部分修改未生效，已显示服务端返回的配置。'
      else if (data.unconfirmed)
        feedback.value = '配置已保存，运行中的账号尚未确认。'
      else
        feedback.value = data.stopped ? '配置已保存，启动账号后生效。' : '配置已保存。'
    }
    catch (e) {
      if (!signal.aborted)
        error.value = getApiErrorMessage(e, '保存插件配置失败')
    }
    finally {
      if (!signal.aborted)
        saving.value = false
    }
  }

  watch(accountId, load, { immediate: true, flush: 'sync' })
  onScopeDispose(() => request?.abort())
  return { accountId, now, active, daily, draft, saved, dirty, editable, loading, saving, error, feedback, load, revert, save }
}
