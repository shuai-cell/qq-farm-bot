import { defineStore } from 'pinia'
import { ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { canClaimSnowShare, normalizeSnowShareFlowState, type SnowShareFlowState } from '@/utils/snow-share-flow'

export const useSnowShareFlowStore = defineStore('snow-share-flow', () => {
  const state = ref<SnowShareFlowState | null>(null)
  const loading = ref(false)
  const claiming = ref(false)
  const error = ref('')
  const notice = ref('')
  let requestVersion = 0
  let accountId = ''

  function isCurrent(version: number, id: string) {
    return version === requestVersion
      && accountId === id
      && String(localStorage.getItem('current_account_id') || '') === id
  }

  function reset() {
    requestVersion++
    accountId = ''
    state.value = null
    loading.value = false
    claiming.value = false
    error.value = ''
    notice.value = ''
  }

  async function refresh(requestedAccountId: string) {
    const id = String(requestedAccountId || '').trim()
    if (!id) {
      reset()
      return false
    }
    const version = ++requestVersion
    accountId = id
    loading.value = true
    error.value = ''
    notice.value = ''
    try {
      const response = await api.get('/api/plugins/snow-share', {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent(version, id))
        return false
      if (!response.data?.ok)
        throw new Error(getApiErrorMessage(response.data, '雪乡分享资格查询失败'))
      state.value = normalizeSnowShareFlowState(response.data.data)
      return true
    }
    catch (cause: any) {
      if (isCurrent(version, id))
        error.value = getApiErrorMessage(cause, '雪乡分享资格查询失败')
      return false
    }
    finally {
      if (isCurrent(version, id))
        loading.value = false
    }
  }

  async function claim(requestedAccountId: string) {
    const id = String(requestedAccountId || '').trim()
    if (!id || accountId !== id || String(localStorage.getItem('current_account_id') || '') !== id
      || !canClaimSnowShare(state.value) || loading.value || claiming.value)
      return false
    const version = requestVersion
    claiming.value = true
    error.value = ''
    notice.value = ''
    try {
      const response = await api.post('/api/plugins/snow-share/claim', {}, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent(version, id))
        return false
      if (!response.data?.ok)
        throw new Error(getApiErrorMessage(response.data, '雪乡分享礼领取失败'))
      state.value = normalizeSnowShareFlowState(response.data.data)
      notice.value = state.value.message || (state.value.status === 'claimed' ? '分享礼领取成功' : '领取请求已完成')
      return true
    }
    catch (cause: any) {
      if (isCurrent(version, id))
        error.value = getApiErrorMessage(cause, '雪乡分享礼领取失败')
      return false
    }
    finally {
      if (isCurrent(version, id))
        claiming.value = false
    }
  }

  return { state, loading, claiming, error, notice, refresh, claim, reset }
})
