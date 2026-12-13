<script setup lang="ts">
import { NModal } from 'naive-ui/es/modal'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'

interface MailItem {
  id: string
  boxType: number
  title: string
  subtitle: string
  sentAt: number
  hasReward: boolean
  claimed: boolean
}
interface MailDetail { id: string, mailType: number, title: string, content: string, sentAt: number, expireAt: number, read: boolean, templateKey: string }

const props = defineProps<{ accountId: string, accountName: string }>()
const emit = defineEmits<{ close: [], claimed: [] }>()
const sceneId = ref(1)
const items = ref<MailItem[]>([])
const loading = ref(false)
const claiming = ref<MailItem | null>(null)
const reading = ref<MailItem | null>(null)
const detail = ref<MailDetail | null>(null)
const busy = computed(() => loading.value || !!claiming.value || !!reading.value)
const error = ref('')
const notice = ref('')
const timeFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai' })
const controller = new AbortController()
const request = { headers: { 'x-account-id': props.accountId }, skipErrorToast: true, timeout: 35000, signal: controller.signal }

function formatDate(timestamp: number) {
  const date = new Date(timestamp * 1000)
  return timestamp > 0 && Number.isFinite(date.getTime()) ? timeFormat.format(date) : '时间未知'
}

async function load(scene = sceneId.value, message = '') {
  if (busy.value || controller.signal.aborted)
    return
  sceneId.value = scene
  notice.value = message
  error.value = ''
  loading.value = true
  items.value = []
  const mails: MailItem[] = []
  // 两个箱型都可能收到奖励邮件，串行查询；任一失败时仍保留另一箱的结果。
  for (const boxType of [1, 2]) {
    try {
      const { data } = await api.get('/api/mailbox', { ...request, params: { sceneId: scene, boxType } })
      if (!data?.ok || !Array.isArray(data.data))
        throw new Error(data?.error || '读取失败')
      for (const item of data.data)
        mails.push({ ...item, boxType })
    }
    catch (cause) {
      error.value += `邮箱 ${boxType}：${getApiErrorMessage(cause, '读取失败')} `
    }
    if (controller.signal.aborted)
      return
  }
  items.value = mails.sort((a, b) => b.sentAt - a.sentAt)
  loading.value = false
}

async function claim(item: MailItem) {
  if (busy.value || !item.id || item.claimed || !item.hasReward)
    return
  claiming.value = item
  notice.value = ''
  let message = ''
  try {
    const { data } = await api.post('/api/mailbox/claim', {
      sceneId: sceneId.value, boxType: item.boxType, emailId: item.id,
    }, { ...request, timeout: 50000 })
    if (!data?.ok)
      throw new Error(data?.error || '领取未确认')
    if (controller.signal.aborted)
      return
    message = data.data?.summary ? `已领取：${data.data.summary}` : '附件已领取'
    emit('claimed')
  }
  catch (cause) {
    error.value = `${getApiErrorMessage(cause, '领取未确认')}。请刷新后核对附件状态。`
    return
  }
  finally {
    claiming.value = null
  }
  await load(sceneId.value, message)
}

async function read(item: MailItem) {
  if (busy.value || !item.id)
    return
  reading.value = item
  detail.value = null
  notice.value = ''
  error.value = ''
  try {
    const { data } = await api.post('/api/mailbox/read', {
      sceneId: sceneId.value, boxType: item.boxType, emailId: item.id,
    }, { ...request, timeout: 45000 })
    if (!data?.ok || data.data?.id !== item.id)
      throw new Error(data?.error || '邮件详情读取失败')
    detail.value = data.data
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '邮件详情读取失败')
  }
  finally {
    reading.value = null
  }
}

onMounted(() => load())
onBeforeUnmount(() => controller.abort())
</script>

<template>
  <NModal :show="true" @update:show="emit('close')">
    <section class="mailbox" role="dialog" aria-modal="true" aria-labelledby="mailbox-title">
      <header>
        <div class="mailbox__identity">
          <h2 id="mailbox-title"><span class="i-carbon-email" aria-hidden="true" /> 收件箱</h2>
          <p>{{ accountName }}</p>
        </div>
        <BaseButton variant="ghost" aria-label="关闭收件箱" @click="emit('close')">
          <span class="i-carbon-close text-xl" aria-hidden="true" />
        </BaseButton>
      </header>
      <div class="mailbox__tools">
        <div class="mailbox__switch" role="group" aria-label="收件场景">
          <button v-for="(label, index) in ['农场', '牧场']" :key="label" type="button" :aria-pressed="sceneId === index + 1" :disabled="busy" @click="sceneId !== index + 1 && load(index + 1)">
            {{ label }}
          </button>
        </div>
        <BaseButton size="sm" variant="secondary" :disabled="busy" :loading="loading" @click="load()">
          <template #icon><span class="i-carbon-renew" /></template>
          刷新
        </BaseButton>
      </div>
      <p v-if="notice" class="mailbox__notice" role="status">{{ notice }}</p>
      <p v-if="error" class="mailbox__error" role="alert">{{ error }}</p>
      <p v-if="loading" class="mailbox__empty" role="status">正在收取邮件…</p>
      <p v-else-if="!items.length && !error" class="mailbox__empty">{{ sceneId === 1 ? '农场' : '牧场' }}暂无邮件</p>
      <ul v-else-if="items.length" class="custom-scrollbar" aria-label="邮件列表">
        <li v-for="item in items" :key="`${item.boxType}:${item.id}`">
          <span class="mailbox__stamp" :class="item.hasReward ? 'i-carbon-gift' : 'i-carbon-email'" aria-hidden="true" />
          <div class="mailbox__copy">
            <button type="button" class="mailbox__title" :disabled="busy" @click="read(item)">{{ item.title || '无标题邮件' }}</button>
            <p v-if="item.subtitle">{{ item.subtitle }}</p>
            <small>邮箱 {{ item.boxType }} · {{ formatDate(item.sentAt) }}</small>
          </div>
          <small v-if="item.hasReward && item.claimed">已领取</small>
          <BaseButton v-else-if="item.hasReward" size="sm" :disabled="busy || !item.id" :loading="claiming === item" @click="claim(item)">
            领取附件
          </BaseButton>
        </li>
      </ul>
      <section v-if="detail" class="mailbox__detail" aria-label="邮件详情">
        <header><strong>{{ detail.title || '无标题邮件' }}</strong><small>{{ detail.templateKey }}</small></header>
        <p>{{ detail.content }}</p>
        <small>发送：{{ formatDate(detail.sentAt) }} · 到期：{{ formatDate(detail.expireAt) }}</small>
      </section>
    </section>
  </NModal>
</template>

<style scoped>
.mailbox {
  display: flex;
  flex-direction: column;
  width: min(540px, calc(100vw - 24px));
  max-height: calc(100dvh - 32px);
  overflow: auto;
  padding: 20px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-solid);
  color: var(--ui-ink);
  box-shadow: var(--ui-shadow-md);
}
header, h2, .mailbox__tools, li {
  display: flex;
  align-items: center;
  gap: 10px;
}
header, .mailbox__tools { justify-content: space-between; }
.mailbox__identity, .mailbox__copy { min-width: 0; }
h2, p, ul { margin: 0; }
h2 { font-size: 18px; }
h2 span, .mailbox__stamp, .mailbox__notice { color: var(--ui-primary); }
p, small { color: var(--ui-muted); font-size: 12px; }
.mailbox__identity p { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mailbox__tools { margin: 16px 0 8px; }
.mailbox__switch { padding: 3px; background: var(--ui-surface-soft); border-radius: 10px; }
.mailbox__switch button {
  padding: 6px 16px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--ui-muted);
  cursor: pointer;
}
.mailbox__switch button[aria-pressed=true] {
  background: var(--ui-surface-solid);
  color: var(--ui-primary);
  box-shadow: var(--ui-shadow-sm);
  font-weight: 600;
}
.mailbox__switch button:disabled { cursor: wait; }
.mailbox__empty { padding: 42px 0; text-align: center; }
.mailbox__error { color: var(--ui-danger, #d76552); overflow-wrap: anywhere; }
ul { list-style: none; padding: 0; overflow-y: auto; }
li { padding: 14px 0; border-top: 1px solid var(--ui-border); }
.mailbox__stamp { flex: none; font-size: 20px; }
.mailbox__copy { flex: 1; overflow-wrap: anywhere; }
.mailbox__title { padding: 0; border: 0; background: transparent; color: var(--ui-ink); font: inherit; font-weight: 650; text-align: left; cursor: pointer; }
.mailbox__title:hover { color: var(--ui-primary); }
.mailbox__title:disabled { cursor: wait; }
.mailbox__detail { display: grid; gap: 10px; margin-top: 14px; padding: 14px; border: 1px solid var(--ui-border); border-radius: 12px; background: var(--ui-surface-soft); }
.mailbox__detail header { align-items: flex-start; }
.mailbox__detail p { color: var(--ui-ink); font-size: 14px; line-height: 1.7; white-space: pre-wrap; }
.mailbox__copy strong { font-size: 14px; }
.mailbox__copy p { margin: 3px 0; }
</style>
