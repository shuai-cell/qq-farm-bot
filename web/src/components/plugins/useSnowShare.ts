import type { SnowSettings } from '@/utils/snow-share'
import { useEventListener, useStorage } from '@vueuse/core'
import { useNotification } from 'naive-ui'
import { NButton } from 'naive-ui/es/button'
import { defineStore } from 'pinia'
import { computed, h, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useAccountStore } from '@/stores/account'
import { useUserStore } from '@/stores/user'
import { readSnowSettings, snowActive, snowDefaults, snowEnd, takeReminder, validCard, validWindow } from '@/utils/snow-share'

export const useSnowShareStore = defineStore('snow-share', () => {
  const accounts = useAccountStore()
  const user = useUserStore()
  const archivedPlugins = useStorage<string[]>('plugin-center-archive', [], undefined, { writeDefaults: false })
  const key = computed(() => user.isAdmin && user.username && accounts.currentAccount
    ? `snow-share:1065:${encodeURIComponent(user.username)}:${accounts.currentAccount.id}`
    : '')
  const settings = ref({ ...snowDefaults })
  const error = ref('')

  function reload() {
    error.value = ''
    try {
      settings.value = readSnowSettings(key.value ? localStorage.getItem(key.value) : null)
      if (settings.value.enabled && Date.now() >= snowEnd) {
        settings.value.enabled = false
        localStorage.setItem(key.value, JSON.stringify(settings.value))
      }
    }
    catch {
      settings.value = { ...snowDefaults }
      error.value = '无法读写本机提醒设置，请检查浏览器存储权限。'
    }
  }
  watch(key, reload, { immediate: true, flush: 'sync' })
  useEventListener(window, 'storage', (event) => {
    if (!event.key || event.key === key.value)
      reload()
  })

  function save(next: SnowSettings) {
    if (!key.value || !snowActive(Date.now()) || !validWindow(next) || (next.url && !validCard(next.url)))
      return false
    try {
      localStorage.setItem(key.value, JSON.stringify(next))
      settings.value = { ...next }
      error.value = ''
      return true
    }
    catch {
      error.value = '保存失败，请检查浏览器存储权限。'
      return false
    }
  }
  return { key, settings, archivedPlugins, error, save, reload }
})

// 挂在登录后的布局上，切换页面不会重建计时或重复提醒。
export function useSnowShareReminder() {
  const store = useSnowShareStore()
  const accounts = useAccountStore()
  const router = useRouter()
  const notification = useNotification()
  watch([() => store.key, () => store.settings, () => store.archivedPlugins.includes('snow-share')], ([key, settings, archived], _, onCleanup) => {
    if (!key || !settings.enabled)
      return
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    let notice: ReturnType<typeof notification.info> | undefined
    function remind() {
      if (disposed || document.hidden || store.key !== key || store.archivedPlugins.includes('snow-share'))
        return
      if (!takeReminder(localStorage, key, Date.now()))
        return
      notice?.destroy()
      notice = notification.info({
        title: '雪乡分享有礼',
        content: `${accounts.currentAccount?.name || accounts.currentAccountId} · 记得查看今日分享礼的领取状态。`,
        action: () => h(NButton, {
          size: 'small',
          type: 'primary',
          onClick: () => {
            notice?.destroy()
            router.push({ name: 'plugin-center', query: { plugin: 'snow-share' } })
          },
        }, () => '查看分享礼'),
      })
    }
    async function check() {
      clearTimeout(timer)
      const now = Date.now()
      if (now >= snowEnd) {
        store.reload()
        return
      }
      if (archived || document.hidden)
        return
      timer = setTimeout(check, 60000 - now % 60000)
      try {
        // 在锁内重读当天标记，兼容同时恢复可见的多个标签页。
        if (navigator.locks)
          await navigator.locks.request(key, remind)
        else
          remind()
      }
      catch {
        store.error = '无法记录今日提醒，请检查浏览器存储权限。'
      }
    }
    document.addEventListener('visibilitychange', check)
    check()
    onCleanup(() => {
      disposed = true
      notice?.destroy()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
    })
  }, { immediate: true })
}
