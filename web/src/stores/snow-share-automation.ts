import { defineStore } from 'pinia'
import { ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'

export interface SnowShareAutomationConfig {
  enabled: boolean
  helperAccountId: string
  start: string
  end: string
  hasLink: boolean
}

export interface SnowShareAutomationState {
  config: SnowShareAutomationConfig
  running: boolean
  lastAttempt: null | { day: string, status: string, message: string, attempted: boolean, updatedAt: number }
}

export const useSnowShareAutomationStore = defineStore('snow-share-automation', () => {
  const state = ref<SnowShareAutomationState | null>(null)
  const loading = ref(false)
  const saving = ref(false)
  const error = ref('')
  let accountId = ''
  let version = 0

  function reset(id = '') {
    version++
    accountId = id
    state.value = null
    loading.value = false
    saving.value = false
    error.value = ''
  }

  async function request(id: string, action: 'load' | 'save' | 'run', input?: unknown) {
    if (!id || localStorage.getItem('current_account_id') !== id || (action !== 'load' && (accountId !== id || loading.value || saving.value)))
      return false
    if (id !== accountId)
      reset(id)
    if (loading.value || saving.value)
      return false
    const sequence = version
    const current = () => sequence === version && id === accountId && localStorage.getItem('current_account_id') === id
    if (action === 'load')
      loading.value = true
    else
      saving.value = true
    error.value = ''
    try {
      const path = `/api/plugins/snow-share/automation${action === 'run' ? '/run' : ''}`
      const config = { headers: { 'x-account-id': id }, skipErrorToast: true } as any
      const response = action === 'load' ? await api.get(path, config) : await api.post(path, input || {}, config)
      if (!current())
        return false
      if (!response.data?.ok)
        throw new Error(getApiErrorMessage(response.data, '雪乡自动分享请求失败'))
      state.value = response.data.data
      return true
    }
    catch (cause) {
      if (current())
        error.value = getApiErrorMessage(cause, '雪乡自动分享请求失败')
      return false
    }
    finally {
      if (current()) {
        loading.value = false
        saving.value = false
      }
    }
  }

  return { state, loading, saving, error, reset, load: (id: string) => request(id, 'load'), save: (id: string, input: unknown) => request(id, 'save', input), run: (id: string) => request(id, 'run') }
})
