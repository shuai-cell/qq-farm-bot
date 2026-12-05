<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { NInput } from 'naive-ui/es/input'
import { NModal } from 'naive-ui/es/modal'
import { storeToRefs } from 'pinia'
import { computed, onUnmounted, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { useAccountStore } from '@/stores/account'

interface ShareCandidate { id: string, timestamp: string, maskedShopGid: string }
interface ShopQuote { basePrice: string, bonusPrice: string, price: string, priceKnown: boolean, remaining: string, canSell: boolean | null }
interface SaleResult { count: string, price: string, total: string, balance: string, quota: string }
interface LinkDetection { label: string, detail: string, appId?: string }

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true })
const accountStore = useAccountStore()
const { currentAccountId } = storeToRefs(accountStore)
const busy = ref(false)
const error = ref('')
const statusMessage = ref('')
const candidates = ref<ShareCandidate[]>([])
const selectedCandidate = ref<ShareCandidate | null>(null)
const shopQuote = ref<ShopQuote | null>(null)
const saleResult = ref<SaleResult | null>(null)
const sellCount = ref('')
const sellConfirmationOpen = ref(false)
const shareText = ref('')
const linkDetection = ref<LinkDetection | null>(null)
let requestSequence = 0
let requestController: AbortController | null = null
const accountRunning = computed(() => accountStore.currentAccount?.running === true)
const accountHint = computed(() => !currentAccountId.value ? '请先选择账号，再扫描 Helper 会话。' : !accountRunning.value ? '当前账号未运行，请先启动账号后再查询或出售。' : '')
const formattedQuotePrice = computed(() => shopQuote.value?.priceKnown ? shopQuote.value.price : '未知')
const canConfirmSell = computed(() => {
  const quote = shopQuote.value
  if (!quote || quote.canSell !== true || !quote.priceKnown || !/^\d+$/.test(quote.remaining) || !/^\d+$/.test(sellCount.value))
    return false
  try {
    const count = BigInt(sellCount.value)
    return count > 0n && count <= BigInt(quote.remaining) && count <= 9223372036854775807n
  }
  catch {
    return false
  }
})

watch([() => props.active, currentAccountId, accountRunning], (_value, previous) => {
  invalidateProbe()
  if (previous && previous[1] !== currentAccountId.value) {
    shareText.value = ''
    linkDetection.value = null
  }
}, { flush: 'sync' })
onUnmounted(invalidateProbe)

function clearProbeResult() {
  busy.value = false
  error.value = ''
  statusMessage.value = ''
  candidates.value = []
  selectedCandidate.value = null
  shopQuote.value = null
  saleResult.value = null
  sellCount.value = ''
  sellConfirmationOpen.value = false
}
function invalidateProbe() {
  requestSequence++
  requestController?.abort()
  requestController = null
  clearProbeResult()
}
function classifyShareLink() {
  linkDetection.value = null
  const normalized = shareText.value.replace(/\\:/g, ':').replace(/\\/g, ' ')
  const rawUrl = normalized.match(/https?:\/\/[^\s<>"']+/i)?.[0]?.replace(/[.,;!?，。；！？)\]}]+$/u, '')
  if (!rawUrl) {
    linkDetection.value = { label: '没有找到链接', detail: '粘贴包含 http 或 https 地址的分享文本后再识别。' }
    return
  }
  let url: URL
  try {
    url = new URL(rawUrl)
  }
  catch {
    linkDetection.value = { label: '链接格式无效', detail: '检查分享文本中的链接后再试。' }
    return
  }
  const host = url.hostname.toLowerCase()
  if (host === 'm.q.qq.com' && /^\/a\/s\/[^/]+\/?$/i.test(url.pathname)) {
    linkDetection.value = { label: 'QQ 小程序分享短链', detail: '已识别 QQ 小程序跳转入口。短链不包含好友铺子凭据，请扫描 Helper 会话获取当日请求。' }
    return
  }
  if (host === 'h5.qzone.qq.com' && /^\/report\/compass\//i.test(url.pathname) && url.searchParams.get('actiontype') === 'ark' && url.searchParams.get('reserves2') === 'com.tencent.miniapp_01') {
    linkDetection.value = { label: 'QQ 小程序分享点击记录', detail: '已识别 Ark 分享点击埋点。埋点参数不包含好友铺子凭据。', appId: url.searchParams.get('appid') || undefined }
    return
  }
  if (host === 'gate-obt.nqf.qq.com' && url.pathname === '/prod/ws') {
    linkDetection.value = { label: 'QQ 农场 WebSocket 连接地址', detail: '这是连接握手地址，不是分享卡业务链接。请扫描 Helper 会话读取 cmd=92 请求。' }
    return
  }
  linkDetection.value = { label: '未识别的 QQ 小程序链接', detail: '当前可识别 QQ 小程序短链和 Ark 分享点击记录。' }
}
function formatCaptureTime(timestamp: string) {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime()))
    return '时间未知'
  return date.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
}
function applyProbeResult(data: any) {
  error.value = ''
  statusMessage.value = ''
  saleResult.value = null
  if (data?.status === 'not-found') {
    candidates.value = []
    selectedCandidate.value = null
    shopQuote.value = null
    statusMessage.value = '当前 Helper 会话没有找到今天成功的好友铺子请求。打开 QQ 中的好友分享卡后再扫描。'
    return
  }
  if (data?.status === 'choose-candidate' && Array.isArray(data.candidates)) {
    candidates.value = data.candidates
    selectedCandidate.value = null
    shopQuote.value = null
    statusMessage.value = '检测到多个不同的当日分享目标，请选择要查询的铺子。'
    return
  }
  if (data?.status === 'queried' && data.candidate && data.shop) {
    candidates.value = []
    selectedCandidate.value = data.candidate
    shopQuote.value = data.shop
    sellCount.value = ''
    statusMessage.value = '行情已更新。出售前会再次核对铺子状态、额度和蜜薯余额。'
    return
  }
  throw new Error('分享卡探测响应结构无效，请重新扫描。')
}
function isCurrent(sequence: number, accountId: string) {
  return props.active && sequence === requestSequence && accountId === String(currentAccountId.value || '')
}
async function probe(candidateId = '') {
  if (!props.active || accountHint.value || busy.value)
    return
  const accountId = String(currentAccountId.value)
  const sequence = ++requestSequence
  clearProbeResult()
  busy.value = true
  const controller = new AbortController()
  requestController = controller
  try {
    const response = await api.post('/api/plugins/qq-miniapp-share-probe/probe', candidateId ? { candidateId } : {}, {
      headers: { 'x-account-id': accountId },
      timeout: 45000,
      signal: controller.signal,
      skipErrorToast: true,
    } as any)
    if (!isCurrent(sequence, accountId))
      return
    if (!response.data?.ok)
      throw new Error(getApiErrorMessage(response.data, '扫描 Helper 会话失败'))
    applyProbeResult(response.data.data)
  }
  catch (cause) {
    if (isCurrent(sequence, accountId))
      error.value = getApiErrorMessage(cause, '扫描 Helper 会话失败')
  }
  finally {
    if (isCurrent(sequence, accountId)) {
      busy.value = false
      requestController = null
    }
  }
}
async function sellToSelectedShop() {
  if (!props.active || accountHint.value || !selectedCandidate.value || !canConfirmSell.value || busy.value)
    return
  const accountId = String(currentAccountId.value || '')
  const sequence = ++requestSequence
  const body = { candidateId: selectedCandidate.value.id, count: sellCount.value }
  const controller = new AbortController()
  requestController = controller
  busy.value = true
  error.value = ''
  try {
    const response = await api.post('/api/plugins/qq-miniapp-share-probe/sell', body, {
      headers: { 'x-account-id': accountId },
      timeout: 45000,
      signal: controller.signal,
      skipErrorToast: true,
    } as any)
    if (!isCurrent(sequence, accountId))
      return
    if (!response.data?.ok)
      throw new Error(getApiErrorMessage(response.data, '出售蜜薯失败'))
    saleResult.value = response.data.data?.sale || null
    if (!saleResult.value)
      throw new Error('出售回包结构无效，请刷新核对。')
    shopQuote.value = null
    sellConfirmationOpen.value = false
    sellCount.value = ''
    statusMessage.value = '出售完成。服务端已在成交前重新核对行情与额度。'
  }
  catch (cause) {
    if (isCurrent(sequence, accountId)) {
      error.value = getApiErrorMessage(cause, '出售蜜薯失败')
      statusMessage.value = '出售结果未确认。请重新扫描并核对当前状态后再决定是否重试。'
      candidates.value = []
      selectedCandidate.value = null
      shopQuote.value = null
      saleResult.value = null
      sellCount.value = ''
      sellConfirmationOpen.value = false
    }
  }
  finally {
    if (isCurrent(sequence, accountId)) {
      busy.value = false
      requestController = null
    }
  }
}
</script>

<template>
  <div class="probe-layout">
    <section class="probe-panel">
      <header class="probe-heading">
        <span class="probe-heading__icon"><span class="i-carbon-link" aria-hidden="true" /></span>
        <div><span class="overline">QQ 小程序 · 以薯换福</span><h2>分享链接探测</h2><p>读取当日分享目标，查询好友铺子行情。</p></div>
      </header>
      <div v-if="accountHint" class="message-box is-warning" role="status">
        {{ accountHint }}
      </div>
      <div class="workflow-note">
        <strong>操作顺序</strong><span>Helper 开启协议模式并记录会话，QQ 打开好友分享卡，再扫描当前 Helper 会话。</span>
      </div>
      <div class="link-detection">
        <label for="share-link-text">链接识别 <small>可选</small></label>
        <NInput id="share-link-text" v-model:value="shareText" type="textarea" :rows="3" :resizable="true" placeholder="粘贴 QQ 小程序链接或抓包 URL 文本" />
        <div class="link-detection__actions">
          <NButton secondary :disabled="!shareText.trim()" @click="classifyShareLink">
            识别链接
          </NButton><span>在本机识别，不发送链接文本。</span>
        </div>
        <div v-if="linkDetection" class="detection-result">
          <strong>{{ linkDetection.label }}</strong><span>{{ linkDetection.detail }}</span><small v-if="linkDetection.appId">小程序 AppID {{ linkDetection.appId }}</small>
        </div>
      </div>
      <div class="scan-action">
        <div><strong>扫描 Helper 会话</strong><span>只处理当天成功配对、包含好友铺子凭据的 cmd=92 请求。</span></div>
        <NButton type="primary" :loading="busy" :disabled="!!accountHint || busy" @click="probe()">
          <template #icon>
            <span class="i-carbon-search" />
          </template>扫描并查询
        </NButton>
      </div>
      <div v-if="error" class="message-box is-error" role="alert">
        {{ error }}
      </div>
      <div v-if="statusMessage" class="message-box" role="status">
        {{ statusMessage }}
      </div>
      <div class="privacy-note">
        <span class="i-carbon-locked" aria-hidden="true" /><span>铺子标识脱敏展示；出售前由服务端复核行情、额度与余额。</span>
      </div>
    </section>

    <aside class="probe-outcomes">
      <section v-if="!candidates.length && !shopQuote && !saleResult" class="outcome-panel empty-outcome">
        <span :class="busy ? 'i-svg-spinners-ring-resize' : 'i-carbon-store'" aria-hidden="true" />
        <h3>{{ busy ? '正在查询好友铺子' : '等待查询' }}</h3>
        <p>{{ busy ? '扫描完成后会显示可选择的当日记录或铺子行情。' : '扫描 Helper 会话，查看当日好友铺子的收购价格与剩余额度。' }}</p>
      </section>
      <section v-if="candidates.length" class="outcome-panel">
        <header class="section-title">
          <div><span class="overline">当日记录</span><h3>选择好友铺子</h3></div><span class="count-badge">{{ candidates.length }} 个目标</span>
        </header>
        <button v-for="candidate in candidates" :key="candidate.id" type="button" class="candidate-row" :disabled="busy" @click="probe(candidate.id)">
          <span class="candidate-row__icon"><span class="i-carbon-store" aria-hidden="true" /></span>
          <span class="candidate-row__identity"><strong>铺子 {{ candidate.maskedShopGid }}</strong><small>{{ formatCaptureTime(candidate.timestamp) }}</small></span>
          <span class="candidate-row__arrow i-carbon-chevron-right" aria-hidden="true" />
        </button>
      </section>
      <section v-if="shopQuote && selectedCandidate" class="outcome-panel">
        <header class="section-title">
          <div><span class="overline">{{ formatCaptureTime(selectedCandidate.timestamp) }}</span><h3>好友铺子行情</h3></div><span class="quote-badge" :class="{ 'is-positive': shopQuote.canSell === true, 'is-warning': shopQuote.canSell === false }">{{ shopQuote.canSell === true ? '可收购' : shopQuote.canSell === false ? '暂停收购' : '状态未知' }}</span>
        </header>
        <div class="quote-stats">
          <div class="quote-stats__price">
            <small>今日收购价</small><strong>{{ formattedQuotePrice }}</strong>
          </div><div><small>基础价</small><strong>{{ shopQuote.basePrice }}</strong></div><div><small>分享加成</small><strong>+{{ shopQuote.bonusPrice }}</strong></div><div><small>剩余额度</small><strong>{{ shopQuote.remaining }}</strong></div>
        </div>
        <div class="sell-controls">
          <label for="sell-count">出售蜜薯数量</label><NInput id="sell-count" v-model:value="sellCount" inputmode="numeric" placeholder="输入正整数" :disabled="busy || shopQuote.canSell !== true" /><NButton type="primary" :disabled="!canConfirmSell || busy || !!accountHint" @click="sellConfirmationOpen = true">
            出售到此铺子
          </NButton>
        </div>
      </section>
      <section v-if="saleResult" class="outcome-panel">
        <header class="section-title">
          <div><span class="overline">{{ selectedCandidate ? formatCaptureTime(selectedCandidate.timestamp) : '' }}</span><h3>本次成交</h3></div><span class="quote-badge is-positive">已完成</span>
        </header>
        <div class="sale-result" role="status">
          <strong>{{ saleResult.count }} 个 × {{ saleResult.price }} = {{ saleResult.total }} 福气币</strong><small>蜜薯余额 {{ saleResult.balance }}，铺子剩余额度 {{ saleResult.quota }}</small>
        </div>
      </section>
    </aside>
    <NModal
      :show="props.active && sellConfirmationOpen"
      preset="dialog"
      title="确认出售蜜薯"
      :content="`确认将 ${sellCount} 个蜜薯出售到该好友铺子吗？提交时服务端会重新检查行情和额度。`"
      positive-text="确认出售"
      negative-text="取消"
      :positive-button-props="{ loading: busy, disabled: busy || !canConfirmSell }"
      :mask-closable="!busy"
      :closable="!busy"
      @positive-click="sellToSelectedShop"
      @negative-click="sellConfirmationOpen = false"
      @close="sellConfirmationOpen = false"
      @update:show="value => { if (!value) sellConfirmationOpen = false }"
    />
  </div>
</template>

<style scoped>
.probe-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(280px, 0.85fr);
  align-items: start;
  gap: 18px;
}
.probe-panel,
.outcome-panel {
  min-width: 0;
  padding: 24px;
  border: 1px solid var(--ui-border);
  border-radius: 20px;
  background: var(--ui-surface);
  box-shadow: var(--ui-shadow-sm);
}
.probe-heading {
  display: flex;
  align-items: center;
  gap: 13px;
}
.probe-heading > div {
  min-width: 0;
}
.probe-heading__icon,
.candidate-row__icon {
  display: grid;
  flex: none;
  width: 48px;
  height: 48px;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--ui-blue) 14%, transparent);
  border-radius: 15px;
  background: var(--ui-blue-soft);
  color: var(--ui-blue);
  font-size: 24px;
}
.overline {
  color: var(--ui-subtle);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
}
.probe-heading h2 {
  margin: 2px 0 0;
  color: var(--ui-ink);
  font-size: 20px;
  font-weight: 750;
}
.probe-heading p {
  margin: 4px 0 0;
  color: var(--ui-muted);
  font-size: 13px;
  line-height: 1.5;
}
.workflow-note,
.detection-result,
.message-box,
.sale-result {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 13px 15px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.workflow-note {
  margin-top: 22px;
}
.workflow-note strong,
.detection-result strong,
.sale-result strong {
  color: var(--ui-ink);
  font-size: 13px;
}
.link-detection {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 23px;
}
.link-detection label,
.sell-controls label {
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: 700;
}
.link-detection label small {
  margin-left: 5px;
  color: var(--ui-subtle);
  font-size: 11px;
  font-weight: 400;
}
.link-detection :deep(textarea) {
  min-height: 72px;
  resize: vertical;
}
.link-detection__actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.link-detection__actions > span,
.detection-result small {
  color: var(--ui-subtle);
  font-size: 11px;
}
.scan-action {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 15px;
  margin-top: 23px;
  padding-top: 20px;
  border-top: 1px solid var(--ui-border);
}
.scan-action > div {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 5px;
}
.scan-action strong {
  color: var(--ui-ink);
  font-size: 13px;
}
.scan-action > div > span {
  color: var(--ui-muted);
  font-size: 11px;
  line-height: 1.65;
}
.scan-action > :deep(.n-button) {
  flex: none;
}
.message-box {
  margin-top: 15px;
}
.message-box.is-error {
  border-color: color-mix(in srgb, var(--ui-danger) 22%, transparent);
  background: var(--ui-danger-soft);
  color: var(--ui-danger);
}
.message-box.is-warning {
  border-color: color-mix(in srgb, var(--ui-warning) 22%, transparent);
  background: var(--ui-warning-soft);
  color: var(--ui-warning);
}
.privacy-note {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 17px;
  color: var(--ui-subtle);
  font-size: 11px;
  line-height: 1.6;
}
.privacy-note > span:first-child {
  flex: none;
  margin-top: 2px;
  font-size: 14px;
}
.probe-outcomes {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 16px;
}
.outcome-panel {
  padding: 21px;
}
.empty-outcome {
  display: flex;
  align-items: center;
  flex-direction: column;
  padding: 44px 25px;
  text-align: center;
}
.empty-outcome > span {
  color: var(--ui-subtle);
  font-size: 35px;
  opacity: 0.65;
}
.empty-outcome h3 {
  margin: 15px 0 0;
  color: var(--ui-muted);
  font-size: 14px;
  font-weight: 650;
}
.empty-outcome p {
  max-width: 260px;
  margin: 7px 0 0;
  color: var(--ui-subtle);
  font-size: 12px;
  line-height: 1.7;
}
.section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 16px;
}
.section-title > div {
  min-width: 0;
}
.section-title h3 {
  margin: 3px 0 0;
  color: var(--ui-ink);
  font-size: 16px;
  font-weight: 700;
}
.count-badge,
.quote-badge {
  flex: none;
  padding: 4px 8px;
  border-radius: 7px;
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
  font-size: 11px;
}
.quote-badge.is-positive {
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
}
.quote-badge.is-warning {
  background: var(--ui-warning-soft);
  color: var(--ui-warning);
}
.candidate-row {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 11px;
  padding: 13px 0;
  border: 0;
  border-top: 1px solid var(--ui-border);
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.candidate-row:disabled {
  cursor: wait;
  opacity: 0.6;
}
.candidate-row:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 3px;
}
.candidate-row__icon {
  width: 36px;
  height: 36px;
  border: 0;
  border-radius: 11px;
  font-size: 18px;
}
.candidate-row__identity {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 5px;
  overflow-wrap: anywhere;
}
.candidate-row__identity strong {
  color: var(--ui-ink);
  font-size: 12px;
}
.candidate-row__identity small,
.candidate-row__arrow {
  color: var(--ui-subtle);
  font-size: 11px;
}
.candidate-row__arrow {
  flex: none;
  font-size: 15px;
  transition: transform 140ms;
}
.candidate-row:hover:not(:disabled) .candidate-row__arrow {
  transform: translateX(3px);
}
.quote-stats {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.quote-stats > div {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 6px;
  padding: 13px;
  border-radius: 11px;
  background: var(--ui-surface-soft);
}
.quote-stats > .quote-stats__price {
  background: var(--ui-primary-soft);
}
.quote-stats small {
  color: var(--ui-muted);
  font-size: 11px;
}
.quote-stats strong {
  color: var(--ui-ink);
  font-size: 20px;
  font-weight: 750;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.quote-stats__price strong {
  color: var(--ui-primary);
}
.sell-controls {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  margin-top: 18px;
}
.sell-controls label {
  margin-bottom: 1px;
}
.sale-result {
  background: var(--ui-primary-soft);
}
.sale-result strong {
  color: var(--ui-primary);
}
.sale-result small {
  color: var(--ui-muted);
  font-size: 12px;
}
@media (max-width: 1000px) {
  .probe-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 600px) {
  .probe-panel,
  .outcome-panel {
    padding: 18px;
    border-radius: 16px;
  }
  .probe-heading {
    gap: 10px;
  }
  .probe-heading__icon {
    width: 42px;
    height: 42px;
    border-radius: 13px;
    font-size: 21px;
  }
  .probe-heading h2 {
    font-size: 18px;
  }
  .scan-action {
    align-items: stretch;
    flex-direction: column;
  }
  .scan-action :deep(.n-button) {
    width: 100%;
  }
  .workflow-note {
    padding: 12px;
  }
  .link-detection__actions > span {
    flex-basis: 100%;
  }
}
@media (prefers-reduced-motion: reduce) {
  .candidate-row__arrow {
    transition: none;
  }
}
</style>
