<script setup lang="ts">
import type {
  DecoderMeta,
  FrameRecord,
  FrameStats,
  MethodSummaryRow,
  NotificationRecord,
  RpcPairRecord,
} from '@/utils/protocol-capture-evidence'
import { NButton } from 'naive-ui/es/button'
import { NInput } from 'naive-ui/es/input'
import { computed, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { useToastStore } from '@/stores/toast'
import {
  buildEvidenceMarkdown,
  decodeStatusLabel,
  filterFrames,
  filterRpcPairs,
  formatFrameSeq,
  pairStatusLabel,
  shortEventName,
  shortRpcName,
} from '@/utils/protocol-capture-evidence'

interface CaptureSettings {
  helperSessionDirectory: string
  retentionDays: number
  maxBytes: number
  resourceServer?: string
  resourceBundle?: string
  resourceBundleVersion?: string
}
interface ManifestResult {
  configured: boolean
  settings: CaptureSettings
  manifestUrl?: string
  manifestSha256?: string
  requestedPaths?: Array<any>
  unresolvedPaths?: Array<any>
  resolvedResources?: Array<any>
  resourceCount?: number
  saved?: boolean
}
interface ActivityRow {
  sequence: number
  connectionId: number
  timestamp: string
  file: string
  method: string
  activityIds: string[]
  bodyBytes: number
  bodySha256: string
  urls: string[]
  resourcePaths: string[]
  resources?: Array<{ id: string, title: string, resourceUrl: string }>
  bulletins?: Array<{ id: string, title: string, resourceUrl: string }>
  decoded: any
  alternateDecoded: any
  rawWireFields: any[]
}
interface CaptureSession {
  date: string
  id: string
  directory?: string
  indexSchemaVersion?: number
  bytes: number
  frameCount: number
  activityCount: number
  activities: ActivityRow[]
  connections: Array<{ connectionId: number, timestamp: string, codePresent: boolean }>
  startedAt?: string
  formatVersion?: number
  frameErrors?: number
  trafficStats?: {
    activityListReplies: number
    activityGroupReplies: number
    activityOperateRequests: number
    plantRequests: number
    harvestRequests: number
    itemSellRequests: number
  }
  frameStats?: FrameStats | null
  decoderMeta?: DecoderMeta | null
  frames?: FrameRecord[]
  rpcPairs?: RpcPairRecord[]
  notifications?: NotificationRecord[]
  methodSummary?: MethodSummaryRow[]
}
interface DiscoveredSession {
  id: string
  directory: string
  startedAt: string
  frameCount: number
}
interface Asset {
  activityId: string
  version: string
  resourceUrl: string
  url?: string
  resourcePath?: string
  file?: string
  sha256?: string
  contentType?: string
  size?: number
  error?: string
  localFile?: string
}
interface CaptureData {
  source: string
  directory: string
  helperSessionDirectory: string
  helperAssetDirectory: string
  indexedAt: string
  sessions: CaptureSession[]
  totalBytes: number
  assets: Asset[]
}

const toast = useToastStore()
const loading = ref(false)
const scanning = ref(false)
const saving = ref(false)
const discovering = ref(false)
const downloading = ref(false)
const resolvingManifest = ref(false)
const loadingFrameDetail = ref(false)

const manifestResult = ref<ManifestResult | null>(null)
const discoveredSessions = ref<DiscoveredSession[]>([])
const settings = ref<CaptureSettings>({
  helperSessionDirectory: '',
  retentionDays: 14,
  maxBytes: 1024 ** 3,
  resourceServer: '',
  resourceBundle: '',
  resourceBundleVersion: '',
})
const data = ref<CaptureData>({
  source: 'qq-farm-code-helper',
  directory: '',
  helperSessionDirectory: '',
  helperAssetDirectory: '',
  indexedAt: '',
  sessions: [],
  totalBytes: 0,
  assets: [],
})
const scanResult = ref<CaptureSession | null>(null)
const expanded = ref('')
const error = ref('')

// 证据分析区视图与筛选状态
type EvidenceTab = 'pairs' | 'frames' | 'notifications' | 'methods'
const activeTab = ref<EvidenceTab>('pairs')

const pairKeyword = ref('')
const pairHideNoise = ref(true)
const pairYshfOnly = ref(false)
const pairStatusFilter = ref('all')
const pairPage = ref(1)
const PAIR_PAGE_SIZE = 40

const frameKeyword = ref('')
const frameHideNoise = ref(true)
const frameKindFilter = ref('all')
const frameDecodeFilter = ref('all')
const framePage = ref(1)
const FRAME_PAGE_SIZE = 50

const notifyKeyword = ref('')
const methodHideNoise = ref(false)

const selectedFrame = ref<FrameRecord | null>(null)
const selectedFrameError = ref('')

const maxGb = computed({
  get: () => String(Number((settings.value.maxBytes / 1024 ** 3).toFixed(1))),
  set: (value: string) => { settings.value.maxBytes = Math.round((Number(value) || 0.01) * 1024 ** 3) },
})
const retentionInput = computed({
  get: () => String(settings.value.retentionDays),
  set: (value: string) => { settings.value.retentionDays = Number(value) || 1 },
})
const usedPercent = computed(() => Math.min(100, Math.round(data.value.totalBytes / Math.max(1, settings.value.maxBytes) * 100)))
const activityCount = computed(() => scanResult.value?.activityCount || data.value.sessions.reduce((sum, session) => sum + session.activityCount, 0))
const resourcesDiscovered = computed(() => scanResult.value?.activities.reduce((sum, row) => sum + row.urls.length + row.resourcePaths.length + (row.resources?.length || 0), 0) || 0)

const allFrames = computed(() => scanResult.value?.frames || [])
const allPairs = computed(() => scanResult.value?.rpcPairs || [])
const allNotifications = computed(() => scanResult.value?.notifications || [])
const allMethodSummary = computed(() => scanResult.value?.methodSummary || [])
const isLegacyIndexWithoutEvidence = computed(() => {
  const session = scanResult.value
  if (!session || !session.frameCount)
    return false
  return !session.decoderMeta && allFrames.value.length === 0 && allPairs.value.length === 0
})

const filteredPairs = computed(() => filterRpcPairs(allPairs.value, {
  keyword: pairKeyword.value,
  hideNoise: pairHideNoise.value,
  yshfOnly: pairYshfOnly.value,
  status: pairStatusFilter.value,
}))
const pairTotalPages = computed(() => Math.max(1, Math.ceil(filteredPairs.value.length / PAIR_PAGE_SIZE)))
const pagedPairs = computed(() => {
  const page = Math.min(pairPage.value, pairTotalPages.value)
  return filteredPairs.value.slice((page - 1) * PAIR_PAGE_SIZE, page * PAIR_PAGE_SIZE)
})

const filteredFrames = computed(() => filterFrames(allFrames.value, {
  keyword: frameKeyword.value,
  hideNoise: frameHideNoise.value,
  kind: frameKindFilter.value,
  decodeStatus: frameDecodeFilter.value,
}))
const frameTotalPages = computed(() => Math.max(1, Math.ceil(filteredFrames.value.length / FRAME_PAGE_SIZE)))
const pagedFrames = computed(() => {
  const page = Math.min(framePage.value, frameTotalPages.value)
  return filteredFrames.value.slice((page - 1) * FRAME_PAGE_SIZE, page * FRAME_PAGE_SIZE)
})

const filteredNotifications = computed(() => {
  const needle = notifyKeyword.value.trim().toLowerCase()
  if (!needle)
    return allNotifications.value
  return allNotifications.value.filter(item =>
    [item.file, formatFrameSeq(item.sequence), item.eventName, item.summary, item.decodeStatus]
      .join(' ')
      .toLowerCase()
      .includes(needle),
  )
})

const filteredMethods = computed(() =>
  allMethodSummary.value.filter(row => !(methodHideNoise.value && row.isNoise)),
)

const frameBySequence = computed(() => {
  const map = new Map<number, FrameRecord>()
  for (const frame of allFrames.value) map.set(frame.sequence, frame)
  return map
})

const relatedPairForSelectedFrame = computed(() => {
  const frame = selectedFrame.value
  if (!frame || !frame.clientSeq || frame.clientSeq === '0')
    return null
  return allPairs.value.find(pair => pair.connectionId === frame.connectionId && pair.clientSeq === frame.clientSeq) || null
})

function prettyBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0)
    return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const power = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  return `${(bytes / 1024 ** power).toFixed(power ? 1 : 0)} ${units[power]}`
}
function formatTime(iso: string) {
  if (!iso)
    return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime()))
    return iso
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}.${String(date.getMilliseconds()).padStart(3, '0')}`
}
function activityTitle(item: ActivityRow) {
  const decoded = item.decoded?.group?.activity || item.alternateDecoded?.groups?.[0]?.head || item.decoded?.activities?.[0]?.activity || {}
  const bulletinTitle = item.bulletins?.[0]?.title || item.decoded?.bulletins?.[0]?.title
  return decoded.name || bulletinTitle || `活动 ${item.activityIds?.[0] || ''}`
}
function uniqueActivities(rows: ActivityRow[]) {
  const unique = new Map<string, ActivityRow>()
  for (const row of rows) unique.set(`${row.connectionId}|${row.method}|${row.bodySha256}`, { ...row, urls: row.urls || [], resourcePaths: row.resourcePaths || [], activityIds: row.activityIds || [], rawWireFields: row.rawWireFields || [] })
  return [...unique.values()].sort((a, b) => b.sequence - a.sequence)
}
function mappedResource(resourcePath: string) {
  const normalized = resourcePath.replace(/\/spriteFrame$/, '')
  return data.value.assets.find(item => String(item.resourcePath || '').replace(/\/spriteFrame$/, '') === normalized && item.resourceUrl) || null
}
function normalizeSession(raw: any): CaptureSession {
  return {
    ...raw,
    connections: raw.connections || [],
    activities: uniqueActivities(raw.activities || []),
    frames: raw.frames || [],
    rpcPairs: raw.rpcPairs || [],
    notifications: raw.notifications || [],
    methodSummary: raw.methodSummary || [],
  }
}

async function refresh() {
  loading.value = true
  error.value = ''
  try {
    const response = await api.get('/api/protocol-capture', { skipErrorToast: true } as any)
    if (!response.data?.ok)
      throw new Error(response.data?.error || '读取 Helper 会话状态失败')
    const incoming = response.data.data || {}
    settings.value = { ...settings.value, ...incoming.settings, ...incoming.manifestSettings }
    data.value = { ...data.value, ...incoming }
    if (incoming.sessions?.[0]) {
      scanResult.value = normalizeSession(incoming.sessions[0])
    }
    else {
      scanResult.value = null
    }
    if (!expanded.value && incoming.sessions?.[0]?.activities?.[0])
      expanded.value = String(incoming.sessions[0].activities[0].sequence)
    if (settings.value.helperSessionDirectory)
      await discoverSiblingSessions(true)
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '读取 Helper 会话状态失败')
  }
  finally {
    loading.value = false
  }
}

async function discoverSiblingSessions(silent = false) {
  const target = settings.value.helperSessionDirectory.trim()
  if (!target) {
    discoveredSessions.value = []
    return
  }
  discovering.value = true
  try {
    const response = await api.get('/api/protocol-capture/helper-session/discover', {
      params: { parent: target },
      skipErrorToast: true,
    } as any)
    if (response.data?.ok) {
      discoveredSessions.value = response.data.data?.sessions || []
      if (!silent)
        toast.success(`发现 ${discoveredSessions.value.length} 个 Helper 会话目录`)
    }
  }
  catch (cause) {
    if (!silent)
      toast.error(getApiErrorMessage(cause, '枚举同级会话目录失败'))
  }
  finally {
    discovering.value = false
  }
}

async function selectAndScanDirectory(directory: string) {
  settings.value.helperSessionDirectory = directory
  await scanSession()
}

async function scanSession() {
  if (!settings.value.helperSessionDirectory.trim()) {
    error.value = '请先输入包含 session.json 与 manifest.jsonl 的 Helper 会话目录'
    return
  }
  scanning.value = true
  error.value = ''
  selectedFrame.value = null
  selectedFrameError.value = ''
  try {
    const response = await api.post('/api/protocol-capture/helper-session/scan', { directory: settings.value.helperSessionDirectory }, { skipErrorToast: true } as any)
    if (!response.data?.ok)
      throw new Error(response.data?.error || '扫描 Helper 会话失败')
    const result = response.data.data
    settings.value = { ...settings.value, ...result.settings }
    scanResult.value = normalizeSession(result)
    data.value = {
      ...data.value,
      ...result,
      sessions: [scanResult.value],
      directory: result.directory,
      helperSessionDirectory: result.directory,
      helperAssetDirectory: result.helperAssetDirectory,
    }
    pairPage.value = 1
    framePage.value = 1
    expanded.value = scanResult.value.activities?.[0] ? String(scanResult.value.activities[0].sequence) : ''
    toast.success(`扫描完成：${result.frameCount} 帧，${result.frameStats?.pairedCalls ?? 0} 对 RPC 调用，${result.frameStats?.notifications ?? 0} 条通知`)
    if (result.frameCount > 0 && !result.decoderMeta && !(result.frames?.length)) {
      error.value = '后端进程返回的是旧版扫描结构（不含 frames / rpcPairs / TSDK 离线解密字段）。请重启 qq-farm-bot 后端服务后再重新扫描。'
    }
    await discoverSiblingSessions(true)
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '扫描 Helper 会话失败')
    toast.error(error.value)
  }
  finally {
    scanning.value = false
  }
}

async function saveSettings() {
  saving.value = true
  try {
    const response = await api.put('/api/protocol-capture/settings', settings.value)
    if (!response.data?.ok)
      throw new Error(response.data?.error || '保存失败')
    settings.value = { ...settings.value, ...response.data.data.settings }
    data.value.helperAssetDirectory = response.data.data.helperAssetDirectory || data.value.helperAssetDirectory
    toast.success('Helper 会话路径与索引设置已保存')
  }
  catch (cause) {
    toast.error(getApiErrorMessage(cause, '保存设置失败'))
  }
  finally {
    saving.value = false
  }
}

async function resolveCocosManifest() {
  resolvingManifest.value = true
  try {
    const response = await api.post('/api/protocol-capture/resource-manifest', settings.value, { skipErrorToast: true } as any)
    if (!response.data?.ok)
      throw new Error(response.data?.error || '读取资源 manifest 失败')
    manifestResult.value = response.data.data
    settings.value = { ...settings.value, ...response.data.data.settings }
    await refresh()
    toast.success(response.data.data.configured ? `资源清单已解析：匹配 ${response.data.data.resolvedResources?.length || 0} 条，待补充 ${response.data.data.unresolvedPaths?.length || 0} 条` : '先填写 CDN、bundle 名与版本号')
  }
  catch (cause) {
    toast.error(getApiErrorMessage(cause, '资源 manifest 解析失败'))
  }
  finally {
    resolvingManifest.value = false
  }
}

async function downloadAssets() {
  downloading.value = true
  try {
    const response = await api.post('/api/protocol-capture/download-assets')
    if (!response.data?.ok)
      throw new Error(response.data?.error || '素材任务失败')
    toast.success(response.data.data?.output || '素材索引处理完成')
    await refresh()
  }
  catch (cause) {
    toast.error(getApiErrorMessage(cause, '素材下载失败'))
  }
  finally {
    downloading.value = false
  }
}

async function openFrameDetail(sequence: number, jumpToFramesTab = false) {
  const cached = frameBySequence.value.get(sequence) || null
  selectedFrame.value = cached
  selectedFrameError.value = ''
  if (jumpToFramesTab) {
    activeTab.value = 'frames'
    frameHideNoise.value = false
    frameKindFilter.value = 'all'
    frameDecodeFilter.value = 'all'
    frameKeyword.value = formatFrameSeq(sequence)
    framePage.value = 1
  }
  const directory = scanResult.value?.directory || settings.value.helperSessionDirectory
  if (!directory)
    return
  loadingFrameDetail.value = true
  try {
    const response = await api.get('/api/protocol-capture/helper-session/frame', {
      params: { directory, file: cached?.file || sequence },
      skipErrorToast: true,
    } as any)
    if (response.data?.ok && response.data.data) {
      selectedFrame.value = response.data.data
    }
    else {
      selectedFrameError.value = response.data?.error || '单帧深度解码失败'
    }
  }
  catch (cause) {
    selectedFrameError.value = getApiErrorMessage(cause, '读取单帧深度解码失败')
  }
  finally {
    loadingFrameDetail.value = false
  }
}

function filterByMethod(row: MethodSummaryRow) {
  activeTab.value = 'pairs'
  pairHideNoise.value = false
  pairYshfOnly.value = false
  pairStatusFilter.value = 'all'
  pairKeyword.value = row.cmd != null ? `cmd ${row.cmd}` : row.rpcKey
  pairPage.value = 1
}

async function copyEvidenceTable() {
  if (!scanResult.value)
    return
  const markdown = buildEvidenceMarkdown(
    scanResult.value.id,
    filteredPairs.value,
    pairYshfOnly.value
      ? allNotifications.value.filter(n => ['gamepb.itempb.ItemNotify', 'gamepb.userpb.BasicNotify'].includes(n.eventName))
      : filteredNotifications.value,
  )
  try {
    await navigator.clipboard.writeText(markdown)
    toast.success(`已复制调用证据 Markdown（${filteredPairs.value.length} 对 RPC）`)
  }
  catch {
    toast.error('剪贴板写入失败，请手动检查浏览器权限')
  }
}

function prettyJson(value: unknown) {
  return JSON.stringify(value, null, 2)
}

onMounted(refresh)
</script>

<template>
  <main class="capture-page">
    <header class="capture-hero cartoon-card">
      <div class="capture-hero__copy">
        <span class="capture-eyebrow"><i class="i-carbon-data-collection" /> HELPER SESSION · OFFLINE EVIDENCE</span>
        <h1>协议采集与调用证据分析</h1>
        <p>只读扫描 QQ 农场助手（Helper v2）会话目录，离线复用 TSDK 解密请求体并按 <code>client_seq</code> 精确配对请求与响应，独立展示服务端通知与单帧 wire/protobuf 证据。</p>
      </div>
      <div class="capture-hero__actions">
        <span class="capture-source"><i />{{ scanResult?.id || '尚未扫描' }}</span>
        <NButton secondary :loading="loading" @click="refresh">
          <i class="i-carbon-renew mr-1" />刷新
        </NButton>
      </div>
      <div class="capture-orbit capture-orbit--one" /><div class="capture-orbit capture-orbit--two" />
    </header>

    <section class="capture-metrics" aria-label="Helper 会话概况">
      <article class="capture-metric cartoon-card">
        <span>会话总帧数</span>
        <strong>{{ scanResult?.frameCount || 0 }}</strong>
        <small>请求 {{ scanResult?.frameStats?.requests ?? 0 }} · 响应 {{ scanResult?.frameStats?.responses ?? 0 }} · 通知 {{ scanResult?.frameStats?.notifications ?? 0 }}</small>
      </article>
      <article class="capture-metric cartoon-card">
        <span>client_seq 配对</span>
        <strong>{{ scanResult?.frameStats?.pairedCalls ?? 0 }}</strong>
        <small>业务调用 {{ scanResult?.frameStats?.businessCalls ?? 0 }} · 未配对/歧义 {{ scanResult?.frameStats?.unpairedCalls ?? 0 }}</small>
      </article>
      <article class="capture-metric cartoon-card">
        <span>TSDK + Protobuf 解码</span>
        <strong>{{ scanResult?.frameStats?.decodedFrames ?? 0 }}</strong>
        <small>TSDK 解密请求 {{ scanResult?.frameStats?.tsdkDecryptedRequests ?? 0 }} · 网关错误 {{ scanResult?.frameStats?.gatewayErrors ?? 0 }}</small>
      </article>
      <article class="capture-metric cartoon-card">
        <span>活动协议与素材</span>
        <strong>{{ activityCount }} / {{ data.assets.length }}</strong>
        <small>以薯换福调用 {{ scanResult?.frameStats?.yshfCalls ?? 0 }} · 资源引用 {{ resourcesDiscovered }}</small>
      </article>
    </section>

    <div v-if="error" class="capture-error">
      <i class="i-carbon-warning-alt" />{{ error }}
      <button @click="scanSession">
        重试扫描
      </button>
    </div>

    <div class="capture-columns">
      <section class="capture-panel cartoon-card">
        <div class="capture-section-heading">
          <div><span class="capture-kicker">01 / SOURCE</span><h2>Helper 会话目录</h2></div>
          <span class="capture-icon"><i class="i-carbon-folder-open" /></span>
        </div>
        <p class="capture-description">
          输入任意包含 <code>session.json</code>、<code>manifest.jsonl</code> 和编号 <code>.bin</code> 的会话目录；可发现同级目录一键切换。扫描只读原目录。
        </p>
        <label class="capture-field">
          <span>会话目录路径</span>
          <NInput v-model:value="settings.helperSessionDirectory" placeholder="例如 D:\...\protocol-captures\session-1795706845015" />
        </label>
        <div class="source-checklist">
          <span><i class="i-carbon-checkmark-filled" /> session.json (v2)</span>
          <span><i class="i-carbon-checkmark-filled" /> manifest.jsonl</span>
          <span><i class="i-carbon-checkmark-filled" /> NNNNNN-send/recv.bin</span>
          <span v-if="scanResult?.decoderMeta?.tsdkAvailable" class="is-ok"><i class="i-carbon-unlocked" /> 离线 TSDK 解密就绪</span>
          <span v-else-if="scanResult?.decoderMeta" class="is-warn"><i class="i-carbon-warning" /> TSDK 不可用（仅保留元数据）</span>
        </div>

        <div v-if="discoveredSessions.length" class="session-switcher">
          <div class="session-switcher__head">
            <span>同级会话目录（{{ discoveredSessions.length }}）</span>
            <button type="button" @click="discoverSiblingSessions(false)">
              重新探测
            </button>
          </div>
          <div class="session-chip-list">
            <button
              v-for="item in discoveredSessions"
              :key="item.directory"
              type="button"
              class="session-chip"
              :class="{ 'is-active': item.directory.toLowerCase() === settings.helperSessionDirectory.trim().toLowerCase() }"
              @click="selectAndScanDirectory(item.directory)"
            >
              <strong>{{ item.id }}</strong>
              <small>{{ item.frameCount }} 帧</small>
            </button>
          </div>
        </div>

        <div class="capture-field-grid">
          <label class="capture-field"><span>索引与素材保留天数</span><NInput v-model:value="retentionInput" inputmode="numeric" /></label>
          <label class="capture-field"><span>索引与素材占用上限（GB）</span><NInput v-model:value="maxGb" inputmode="decimal" /></label>
        </div>
        <div class="capture-storage">
          <div><span>bot 本地副本空间</span><b>{{ usedPercent }}%</b></div>
          <div class="capture-progress"><i :style="{ width: `${usedPercent}%` }" /></div>
          <small class="capture-path">{{ data.helperAssetDirectory || 'runtime/protocol-captures/<hash>/assets' }}</small>
        </div>
        <div class="capture-actions">
          <NButton type="primary" :loading="scanning" @click="scanSession">
            <i class="i-carbon-search mr-1" />扫描并分析会话
          </NButton>
          <NButton secondary :loading="discovering" @click="discoverSiblingSessions(false)">
            <i class="i-carbon-folder-details mr-1" />探测同级会话
          </NButton>
          <NButton secondary :loading="saving" @click="saveSettings">
            <i class="i-carbon-save mr-1" />保存设置
          </NButton>
        </div>
        <div class="capture-notice">
          <i class="i-carbon-information" />
          <span>不读取 <code>handshakes</code> 目录，不保存明文 Code / Token / GID / share_key；请求体优先通过本地 TSDK 离线解密并校验加解密往返一致，失败时明确标注状态而不伪装为明文。</span>
        </div>
      </section>

      <section class="capture-panel capture-assets cartoon-card">
        <div class="capture-section-heading">
          <div><span class="capture-kicker">02 / ACTIVITY &amp; ASSETS</span><h2>活动协议与资源清单</h2></div>
          <span class="capture-icon capture-icon--gold"><i class="i-carbon-catalog" /></span>
        </div>
        <div class="manifest-config">
          <h3><i class="i-carbon-catalog" /> Cocos CDN 资源清单</h3>
          <p>活动 body 中的 resource paths 不是可下载 URL。配置该版本小程序 <code>settings.json</code> 里的 assets.server、remoteBundles 与 bundleVers，按 Cocos manifest/native redirect 精确映射。</p>
          <div class="manifest-grid">
            <label class="capture-field"><span>CDN server</span><NInput v-model:value="settings.resourceServer" placeholder="https://cdn-resource.nqf.qq.com/release/" /></label>
            <label class="capture-field"><span>Remote bundle</span><NInput v-model:value="settings.resourceBundle" placeholder="例如 activity / extraRes" /></label>
            <label class="capture-field"><span>Bundle version</span><NInput v-model:value="settings.resourceBundleVersion" placeholder="settings.json 中对应的 bundleVers 值" /></label>
          </div>
          <div class="manifest-actions">
            <NButton secondary :loading="resolvingManifest" :disabled="!settings.resourceServer || !settings.resourceBundle || !settings.resourceBundleVersion" @click="resolveCocosManifest">
              <i class="i-carbon-search mr-1" />解析 Cocos manifest
            </NButton>
            <span v-if="manifestResult?.configured">{{ manifestResult.resolvedResources?.length || 0 }} 已映射 · {{ manifestResult.unresolvedPaths?.length || 0 }} 待处理</span>
          </div>
          <div v-if="manifestResult?.manifestUrl" class="manifest-proof">
            <code>{{ manifestResult.manifestUrl }}</code>
            <small>manifest SHA-256 {{ manifestResult.manifestSha256 }}</small>
          </div>
        </div>
        <div v-if="scanResult" class="activity-summary">
          <div class="activity-summary__top">
            <span class="activity-badge"><i class="i-carbon-gift" />{{ scanResult.id }}</span>
            <span>{{ scanResult.frameCount }} 帧 · {{ prettyBytes(scanResult.bytes) }}</span>
          </div>
          <div class="activity-id-row">
            <span v-for="activityId in [...new Set(scanResult.activities.flatMap(item => item.activityIds))].slice(0, 12)" :key="activityId" class="activity-id-chip">{{ activityId }}</span>
          </div>
          <div v-if="scanResult.trafficStats" class="activity-id-row" aria-label="本地帧方法计数">
            <span class="activity-id-chip">List {{ scanResult.trafficStats.activityListReplies }}</span>
            <span class="activity-id-chip">GetGroup {{ scanResult.trafficStats.activityGroupReplies }}</span>
            <span class="activity-id-chip">Operate {{ scanResult.trafficStats.activityOperateRequests }}</span>
            <span class="activity-id-chip">Plant {{ scanResult.trafficStats.plantRequests }}</span>
            <span class="activity-id-chip">Harvest {{ scanResult.trafficStats.harvestRequests }}</span>
            <span class="activity-id-chip">Sell {{ scanResult.trafficStats.itemSellRequests }}</span>
          </div>
        </div>
        <div v-if="scanResult?.activities.length" class="asset-list">
          <article v-for="activity in scanResult.activities" :key="`${activity.sequence}-${activity.method}`" class="activity-row">
            <button class="activity-row__toggle" :aria-expanded="expanded === `${activity.sequence}`" @click="expanded = expanded === `${activity.sequence}` ? '' : `${activity.sequence}`">
              <span class="activity-method">{{ activity.method }}</span>
              <strong>{{ activityTitle(activity) }}</strong>
              <span class="activity-seq">#{{ formatFrameSeq(activity.sequence) }} · conn {{ activity.connectionId }}</span>
              <i class="session-chevron i-carbon-chevron-down" :class="{ rotated: expanded === `${activity.sequence}` }" />
            </button>
            <div v-if="expanded === `${activity.sequence}`" class="activity-detail">
              <div class="activity-meta">
                <code>{{ activity.activityIds.join(' · ') }}</code>
                <time>{{ activity.timestamp }}</time>
                <span>{{ prettyBytes(activity.bodyBytes) }}</span>
                <button type="button" class="link-jump" @click="openFrameDetail(activity.sequence, true)">
                  跳转原帧 #{{ formatFrameSeq(activity.sequence) }}
                </button>
              </div>
              <div v-if="activity.resources?.length" class="resource-block">
                <h3>关联公告素材</h3>
                <div v-for="resource in activity.resources" :key="resource.id" class="bulletin-resource">
                  <strong>{{ resource.title }}</strong><span>{{ resource.id }}</span>
                  <a :href="resource.resourceUrl" target="_blank" rel="noreferrer">{{ resource.resourceUrl }}</a>
                </div>
              </div>
              <div v-if="activity.urls.length" class="resource-block">
                <h3>HTTPS 资源</h3>
                <a v-for="url in activity.urls" :key="url" :href="url" target="_blank" rel="noreferrer">{{ url }}</a>
              </div>
              <div v-if="activity.resourcePaths.length" class="resource-block">
                <h3>Cocos 资源路径</h3>
                <div v-for="resourcePath in activity.resourcePaths" :key="resourcePath" class="mapped-resource">
                  <code>{{ resourcePath }}</code>
                  <a v-if="mappedResource(resourcePath)" :href="mappedResource(resourcePath)?.url" target="_blank" rel="noreferrer">{{ mappedResource(resourcePath)?.url }}</a>
                  <span v-else>需要该版本的 Cocos manifest 才能映射 CDN URL</span>
                </div>
              </div>
              <details><summary>查看脱敏活动 JSON</summary><pre>{{ prettyJson(activity.decoded || activity.alternateDecoded) }}</pre></details>
              <details><summary>查看原始 wire 字段结构</summary><pre>{{ prettyJson(activity.rawWireFields) }}</pre><code>SHA-256 {{ activity.bodySha256 }}</code></details>
            </div>
          </article>
        </div>
        <div v-else class="capture-empty">
          <span class="capture-empty__icon"><i class="i-carbon-search-locate" /></span>
          <strong>尚无 Helper 会话分析结果</strong>
          <p>在左侧填入包含 <code>session.json</code> 与 <code>manifest.jsonl</code> 的目录，点击“扫描并分析会话”。</p>
        </div>
        <div class="asset-actions">
          <NButton type="primary" :loading="downloading" :disabled="!scanResult" @click="downloadAssets">
            <i class="i-carbon-download mr-1" />下载 HTTPS 素材
          </NButton>
          <span>按活动 ID / Helper 版本 / SHA-256 清单去重</span>
        </div>
        <div v-if="data.assets.length" class="asset-list asset-list--downloaded">
          <article v-for="(asset, index) in data.assets.slice(0, 12)" :key="`${asset.resourceUrl}-${asset.resourcePath}-${index}`" class="asset-row">
            <span class="asset-thumb"><i class="i-carbon-image" /></span>
            <div class="asset-copy">
              <strong>{{ asset.activityId || '活动资源' }}</strong>
              <span>{{ asset.file || asset.resourceUrl || asset.resourcePath }}</span>
              <code v-if="asset.sha256">{{ asset.contentType }} · {{ prettyBytes(asset.size || 0) }} · {{ asset.sha256.slice(0, 16) }}…</code>
              <em v-else>{{ asset.error || '路径映射待解析' }}</em>
            </div>
            <i class="asset-status" :class="asset.sha256 ? 'is-done' : 'is-pending'" />
          </article>
        </div>
      </section>
    </div>

    <!-- 03 / FRAME & RPC CALL EVIDENCE WORKBENCH -->
    <section class="capture-panel capture-evidence-board cartoon-card">
      <div class="capture-section-heading">
        <div>
          <span class="capture-kicker">03 / CALL EVIDENCE WORKBENCH</span>
          <h2>抓包帧与调用证据（按 client_seq 精确配对）</h2>
        </div>
        <div class="workbench-head-actions">
          <NButton secondary size="small" :disabled="!scanResult || !filteredPairs.length" @click="copyEvidenceTable">
            <i class="i-carbon-copy mr-1" />复制调用证据 Markdown
          </NButton>
        </div>
      </div>

      <div v-if="!scanResult" class="session-blank">
        <i class="i-carbon-document-unknown" />
        <span>扫描任意 Helper v2 会话目录后，这里会展示按 <code>client_seq</code> 配对的 RPC 调用链、全量帧清单、服务端推送通知、命令汇总与单帧解码详情。</span>
      </div>

      <template v-else>
        <div v-if="isLegacyIndexWithoutEvidence" class="capture-error">
          <i class="i-carbon-warning-alt" />
          <span>当前索引（{{ scanResult.frameCount }} 帧）由旧版后端生成，尚未包含全帧调用证据与 TSDK 解密信息。请先<strong>重启后端服务</strong>（加载最新 <code>core</code> 编译产物），再点击“扫描并分析会话”。</span>
          <button type="button" @click="scanSession">
            重新扫描
          </button>
        </div>
        <div class="evidence-tabs" role="tablist">
          <button type="button" role="tab" :aria-selected="activeTab === 'pairs'" class="evidence-tab" :class="{ 'is-active': activeTab === 'pairs' }" @click="activeTab = 'pairs'">
            <i class="i-carbon-arrows-horizontal" />
            <span>调用配对证据</span>
            <b>{{ filteredPairs.length }}/{{ allPairs.length }}</b>
          </button>
          <button type="button" role="tab" :aria-selected="activeTab === 'frames'" class="evidence-tab" :class="{ 'is-active': activeTab === 'frames' }" @click="activeTab = 'frames'">
            <i class="i-carbon-list" />
            <span>全量帧清单</span>
            <b>{{ filteredFrames.length }}/{{ allFrames.length }}</b>
          </button>
          <button type="button" role="tab" :aria-selected="activeTab === 'notifications'" class="evidence-tab" :class="{ 'is-active': activeTab === 'notifications' }" @click="activeTab = 'notifications'">
            <i class="i-carbon-notification" />
            <span>服务端通知</span>
            <b>{{ filteredNotifications.length }}</b>
          </button>
          <button type="button" role="tab" :aria-selected="activeTab === 'methods'" class="evidence-tab" :class="{ 'is-active': activeTab === 'methods' }" @click="activeTab = 'methods'">
            <i class="i-carbon-chart-bar" />
            <span>RPC / 命令汇总</span>
            <b>{{ filteredMethods.length }}</b>
          </button>
        </div>

        <div class="workbench-split" :class="{ 'has-drawer': !!selectedFrame }">
          <div class="workbench-main">
            <!-- Tab 1: RPC Pairs -->
            <template v-if="activeTab === 'pairs'">
              <div class="filter-bar">
                <NInput v-model:value="pairKeyword" size="small" clearable placeholder="搜索 client_seq / 帧号 / RPC / cmd 92 / 摘要…" class="filter-search" @update:value="pairPage = 1" />
                <label class="filter-toggle"><input v-model="pairHideNoise" type="checkbox" @change="pairPage = 1"><span>隐藏保活与反作弊噪音</span></label>
                <label class="filter-toggle"><input v-model="pairYshfOnly" type="checkbox" @change="pairPage = 1"><span>仅看以薯换福</span></label>
                <select v-model="pairStatusFilter" class="filter-select" @change="pairPage = 1">
                  <option value="all">全部配对状态</option>
                  <option value="paired">已配对</option>
                  <option value="unpaired">未配对 / 歧义</option>
                  <option value="errors">仅网关错误</option>
                </select>
              </div>
              <p class="evidence-rule-note">
                <i class="i-carbon-rule" /> 配对主键：<code>connection_id + client_seq</code>（不按相邻帧猜测）。中间穿插帧数单独标出；紧随响应的 <code>ItemNotify / BasicNotify</code> 仅作为时间邻近上下文提示。
              </p>
              <div v-if="pagedPairs.length" class="evidence-table-wrap">
                <table class="evidence-table">
                  <thead>
                    <tr>
                      <th>请求 → 响应帧</th>
                      <th>client_seq</th>
                      <th>RPC / 命令</th>
                      <th>状态与解码</th>
                      <th>调用结果与用途摘要</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="pair in pagedPairs" :key="pair.id" :class="{ 'is-yshf': pair.isYshf, 'is-warn': pair.status !== 'paired' || pair.errorCode !== '0' }">
                      <td class="col-frames">
                        <div class="frame-pair-links">
                          <button v-if="pair.request" type="button" class="frame-pill is-req" @click="openFrameDetail(pair.request.sequence)">
                            {{ formatFrameSeq(pair.request.sequence) }}
                          </button>
                          <span v-else class="frame-pill is-miss">—</span>
                          <span class="pair-arrow">→</span>
                          <button v-if="pair.response" type="button" class="frame-pill is-resp" @click="openFrameDetail(pair.response.sequence)">
                            {{ formatFrameSeq(pair.response.sequence) }}
                          </button>
                          <span v-else class="frame-pill is-miss">—</span>
                        </div>
                        <small v-if="pair.interleavedCount > 0" class="interleave-tag">穿插 {{ pair.interleavedCount }} 帧</small>
                        <small v-if="pair.latencyMs !== null" class="latency-tag">{{ pair.latencyMs }} ms</small>
                      </td>
                      <td class="col-seq">
                        <code>{{ pair.clientSeq }}</code>
                        <small>conn {{ pair.connectionId }}</small>
                      </td>
                      <td class="col-rpc">
                        <div class="rpc-title">
                          <strong>{{ shortRpcName(pair.service, pair.method) }}</strong>
                          <span v-if="pair.cmd !== null" class="cmd-badge">cmd {{ pair.cmd }}{{ pair.cmdLabel ? ` · ${pair.cmdLabel}` : '' }}</span>
                        </div>
                        <small class="rpc-full">{{ pair.rpcKey || '—' }}</small>
                      </td>
                      <td class="col-status">
                        <span class="status-badge" :class="pair.status === 'paired' ? 'is-ok' : 'is-warn'">{{ pairStatusLabel(pair.status) }}</span>
                        <span class="code-badge" :class="pair.errorCode === '0' ? 'is-ok' : 'is-err'">err={{ pair.errorCode }}</span>
                        <small v-if="pair.request" class="decode-mini">Req: {{ decodeStatusLabel(pair.request.decodeStatus) }}</small>
                        <small v-if="pair.response" class="decode-mini">Rsp: {{ decodeStatusLabel(pair.response.decodeStatus) }}</small>
                      </td>
                      <td class="col-summary">
                        <div v-if="pair.requestSummary" class="summary-line">
                          <em>Req</em><span>{{ pair.requestSummary }}</span>
                        </div>
                        <div v-if="pair.responseSummary" class="summary-line">
                          <em>Rsp</em><span>{{ pair.responseSummary }}</span>
                        </div>
                        <div v-if="!pair.requestSummary && !pair.responseSummary" class="summary-muted">
                          {{ pair.response?.protobufType || pair.request?.protobufType || '点击左侧帧号查看解码与 wire 字段' }}
                        </div>
                        <div v-if="pair.nearbyNotifications.length" class="nearby-notify-list">
                          <button
                            v-for="notify in pair.nearbyNotifications"
                            :key="notify.sequence"
                            type="button"
                            class="notify-hint-chip"
                            title="时间邻近通知（非 client_seq 配对，点击跳转原帧）"
                            @click="openFrameDetail(notify.sequence)"
                          >
                            <i class="i-carbon-notification" />
                            <span>#{{ formatFrameSeq(notify.sequence) }} {{ shortEventName(notify.eventName) }}</span>
                            <em v-if="notify.summary">{{ notify.summary }}</em>
                          </button>
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div v-else class="session-blank">
                <i class="i-carbon-filter-remove" /><span>当前筛选条件下没有匹配的调用记录。</span>
              </div>
              <div v-if="pairTotalPages > 1" class="pager-bar">
                <NButton size="tiny" secondary :disabled="pairPage <= 1" @click="pairPage--">
                  上一页
                </NButton>
                <span>第 {{ pairPage }} / {{ pairTotalPages }} 页（共 {{ filteredPairs.length }} 条）</span>
                <NButton size="tiny" secondary :disabled="pairPage >= pairTotalPages" @click="pairPage++">
                  下一页
                </NButton>
              </div>
            </template>

            <!-- Tab 2: All Frames -->
            <template v-else-if="activeTab === 'frames'">
              <div class="filter-bar">
                <NInput v-model:value="frameKeyword" size="small" clearable placeholder="搜索帧号 / 文件名 / client_seq / RPC / Event / Protobuf 类型…" class="filter-search" @update:value="framePage = 1" />
                <label class="filter-toggle"><input v-model="frameHideNoise" type="checkbox" @change="framePage = 1"><span>隐藏保活/反作弊</span></label>
                <select v-model="frameKindFilter" class="filter-select" @change="framePage = 1">
                  <option value="all">全部方向/类型</option>
                  <option value="request">请求 (send)</option>
                  <option value="response">响应 (recv)</option>
                  <option value="notify">通知 (notify)</option>
                  <option value="unknown">未知</option>
                </select>
                <select v-model="frameDecodeFilter" class="filter-select" @change="framePage = 1">
                  <option value="all">全部解码状态</option>
                  <option value="decoded">已解码</option>
                  <option value="non-decoded">Wire / 未解码</option>
                </select>
              </div>
              <div v-if="pagedFrames.length" class="evidence-table-wrap">
                <table class="evidence-table">
                  <thead>
                    <tr>
                      <th>帧号 / 文件</th>
                      <th>类型 / 时间</th>
                      <th>client_seq</th>
                      <th>RPC / 事件</th>
                      <th>解码状态与摘要</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="frame in pagedFrames"
                      :key="frame.file"
                      class="clickable-row"
                      :class="{ 'is-selected': selectedFrame?.sequence === frame.sequence, 'is-yshf': frame.isYshf }"
                      @click="openFrameDetail(frame.sequence)"
                    >
                      <td class="col-frames">
                        <code class="frame-file">{{ frame.file }}</code>
                        <small>{{ prettyBytes(frame.frameBytes) }} · body {{ frame.bodyBytes }} B</small>
                      </td>
                      <td>
                        <span class="kind-pill" :class="`is-${frame.kind}`">{{ frame.kind }}</span>
                        <small class="time-mini">{{ formatTime(frame.timestamp) }}</small>
                      </td>
                      <td class="col-seq">
                        <code>{{ frame.clientSeq === '0' ? '—' : frame.clientSeq }}</code>
                        <small>conn {{ frame.connectionId }}</small>
                      </td>
                      <td class="col-rpc">
                        <strong>{{ frame.kind === 'notify' ? shortEventName(frame.eventName) : shortRpcName(frame.service, frame.method) }}</strong>
                        <span v-if="frame.cmd !== null" class="cmd-badge">cmd {{ frame.cmd }}</span>
                        <small class="rpc-full">{{ frame.protobufType || frame.rpcKey || frame.eventName || '—' }}</small>
                      </td>
                      <td class="col-summary">
                        <div class="decode-row">
                          <span class="status-badge" :class="['decoded-protobuf', 'decoded-tsdk-protobuf', 'decoded-empty'].includes(frame.decodeStatus) ? 'is-ok' : 'is-warn'">
                            {{ decodeStatusLabel(frame.decodeStatus) }}
                          </span>
                          <span v-if="frame.tsdkRoundtripIdentical === true && frame.tsdkStatus === 'decrypted'" class="roundtrip-badge">TSDK 往返一致</span>
                          <span v-if="frame.unknownFields.length" class="unknown-badge">未知字段 {{ frame.unknownFields.join(',') }}</span>
                        </div>
                        <div v-if="frame.summary" class="summary-line">
                          <span>{{ frame.summary }}</span>
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div v-else class="session-blank">
                <i class="i-carbon-filter-remove" /><span>没有匹配的帧记录。</span>
              </div>
              <div v-if="frameTotalPages > 1" class="pager-bar">
                <NButton size="tiny" secondary :disabled="framePage <= 1" @click="framePage--">
                  上一页
                </NButton>
                <span>第 {{ framePage }} / {{ frameTotalPages }} 页（共 {{ filteredFrames.length }} 帧）</span>
                <NButton size="tiny" secondary :disabled="framePage >= frameTotalPages" @click="framePage++">
                  下一页
                </NButton>
              </div>
            </template>

            <!-- Tab 3: Notifications -->
            <template v-else-if="activeTab === 'notifications'">
              <div class="filter-bar">
                <NInput v-model:value="notifyKeyword" size="small" clearable placeholder="搜索通知事件名 / 帧号 / 物品变更摘要…" class="filter-search" />
              </div>
              <div v-if="filteredNotifications.length" class="evidence-table-wrap">
                <table class="evidence-table">
                  <thead>
                    <tr>
                      <th>通知帧</th>
                      <th>时间</th>
                      <th>事件类型</th>
                      <th>解码状态</th>
                      <th>通知摘要</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="notify in filteredNotifications" :key="notify.file" class="clickable-row" :class="{ 'is-selected': selectedFrame?.sequence === notify.sequence }" @click="openFrameDetail(notify.sequence)">
                      <td>
                        <button type="button" class="frame-pill is-notify" @click.stop="openFrameDetail(notify.sequence)">
                          {{ formatFrameSeq(notify.sequence) }}
                        </button>
                      </td>
                      <td><small class="time-mini">{{ formatTime(notify.timestamp) }}</small></td>
                      <td>
                        <strong>{{ shortEventName(notify.eventName) }}</strong>
                        <small class="rpc-full">{{ notify.eventName }}</small>
                      </td>
                      <td>
                        <span class="status-badge" :class="notify.decodeStatus === 'decoded-protobuf' ? 'is-ok' : 'is-warn'">{{ decodeStatusLabel(notify.decodeStatus) }}</span>
                      </td>
                      <td>
                        <div class="summary-line"><span>{{ notify.summary || '点击查看解码 JSON 与 wire 字段' }}</span></div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div v-else class="session-blank">
                <i class="i-carbon-notification-off" /><span>本会话无匹配的服务端推送通知。</span>
              </div>
            </template>

            <!-- Tab 4: Method Summary -->
            <template v-else-if="activeTab === 'methods'">
              <div class="filter-bar">
                <label class="filter-toggle"><input v-model="methodHideNoise" type="checkbox"><span>隐藏保活与反作弊接口</span></label>
              </div>
              <div v-if="filteredMethods.length" class="evidence-table-wrap">
                <table class="evidence-table">
                  <thead>
                    <tr>
                      <th>RPC / 命令</th>
                      <th>请求 / 响应</th>
                      <th>已配对</th>
                      <th>已解码帧</th>
                      <th>样本帧（点击跳转）</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="row in filteredMethods" :key="`${row.rpcKey}-${row.cmd ?? 'none'}`" :class="{ 'is-yshf': row.isYshf }">
                      <td class="col-rpc">
                        <div class="rpc-title">
                          <button type="button" class="method-link" @click="filterByMethod(row)">
                            {{ shortRpcName(row.service, row.method) }}
                          </button>
                          <span v-if="row.cmd !== null" class="cmd-badge">cmd {{ row.cmd }}{{ row.cmdLabel ? ` · ${row.cmdLabel}` : '' }}</span>
                        </div>
                        <small class="rpc-full">{{ row.rpcKey }}</small>
                      </td>
                      <td><code>{{ row.requestCount }} / {{ row.responseCount }}</code></td>
                      <td><code>{{ row.pairedCount }}</code></td>
                      <td><code>{{ row.decodedCount }}</code><small v-if="row.errorCount" class="err-count">err {{ row.errorCount }}</small></td>
                      <td>
                        <div class="sample-frame-list">
                          <button v-for="seq in row.sampleFrames.slice(0, 6)" :key="seq" type="button" class="frame-pill is-neutral" @click="openFrameDetail(seq)">
                            #{{ formatFrameSeq(seq) }}
                          </button>
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </template>
          </div>

          <!-- Right Frame Inspector Drawer -->
          <aside v-if="selectedFrame" class="frame-inspector" aria-label="单帧解码详情">
            <div class="inspector-head">
              <div>
                <span class="capture-kicker">FRAME INSPECTOR</span>
                <h3>{{ selectedFrame.file }}</h3>
              </div>
              <button type="button" class="inspector-close" aria-label="关闭单帧详情" @click="selectedFrame = null">
                <i class="i-carbon-close" />
              </button>
            </div>

            <div class="inspector-meta-grid">
              <div><span>方向 / 类型</span><strong>{{ selectedFrame.kind }} ({{ selectedFrame.direction }})</strong></div>
              <div><span>client_seq</span><strong>{{ selectedFrame.clientSeq }} (conn {{ selectedFrame.connectionId }})</strong></div>
              <div><span>网关错误码</span><strong>{{ selectedFrame.errorCode }} {{ selectedFrame.errorMessage }}</strong></div>
              <div><span>Protobuf 类型</span><strong>{{ selectedFrame.protobufType || '未匹配本地类型' }}</strong></div>
              <div><span>解码状态</span><strong>{{ decodeStatusLabel(selectedFrame.decodeStatus) }}</strong></div>
              <div><span>TSDK 状态</span><strong>{{ selectedFrame.tsdkStatus }}{{ selectedFrame.tsdkRoundtripIdentical === true ? ' · 往返一致' : selectedFrame.tsdkRoundtripIdentical === false ? ' · 往返不一致' : '' }}</strong></div>
              <div><span>重编码校验</span><strong>{{ selectedFrame.reencodedIdentical === true ? '一致 (identical)' : selectedFrame.reencodedIdentical === false ? '有差异' : '—' }}</strong></div>
              <div><span>未知字段号</span><strong>{{ selectedFrame.unknownFields.length ? selectedFrame.unknownFields.join(', ') : '无' }}</strong></div>
            </div>

            <div v-if="relatedPairForSelectedFrame" class="inspector-pair-box">
              <span>关联 RPC 配对（client_seq={{ relatedPairForSelectedFrame.clientSeq }} · {{ pairStatusLabel(relatedPairForSelectedFrame.status) }}）</span>
              <div class="frame-pair-links">
                <button v-if="relatedPairForSelectedFrame.request" type="button" class="frame-pill is-req" @click="openFrameDetail(relatedPairForSelectedFrame.request.sequence)">
                  Req #{{ formatFrameSeq(relatedPairForSelectedFrame.request.sequence) }}
                </button>
                <span class="pair-arrow">→</span>
                <button v-if="relatedPairForSelectedFrame.response" type="button" class="frame-pill is-resp" @click="openFrameDetail(relatedPairForSelectedFrame.response.sequence)">
                  Rsp #{{ formatFrameSeq(relatedPairForSelectedFrame.response.sequence) }}
                </button>
              </div>
            </div>

            <div v-if="loadingFrameDetail" class="inspector-loading">
              正在读取单帧深度 wire 结构…
            </div>
            <div v-if="selectedFrameError" class="inspector-warn">
              {{ selectedFrameError }}
            </div>

            <div class="inspector-hashes">
              <code>raw SHA-256: {{ selectedFrame.rawSha256 }}</code>
              <code>body SHA-256: {{ selectedFrame.bodySha256 }} ({{ selectedFrame.bodyBytes }} B)</code>
            </div>

            <div v-if="selectedFrame.decoded !== null" class="inspector-block">
              <h4>脱敏解码 JSON</h4>
              <pre>{{ prettyJson(selectedFrame.decoded) }}</pre>
            </div>
            <div v-else class="inspector-block">
              <h4>解码说明</h4>
              <p class="inspector-note">
                当前帧未解析为具名 Protobuf 对象（状态：<code>{{ selectedFrame.decodeStatus }}</code>）。下方保留原始/解密后 wire 字段结构作为取证依据。
              </p>
            </div>

            <details open class="inspector-block">
              <summary>Body Wire 字段结构（{{ (selectedFrame.detailedWireFields || selectedFrame.bodyWire || []).length }} 项）</summary>
              <pre>{{ prettyJson(selectedFrame.detailedWireFields || selectedFrame.bodyWire || []) }}</pre>
            </details>
          </aside>
        </div>
      </template>
    </section>

    <section class="capture-panel capture-sessions cartoon-card">
      <div class="capture-section-heading capture-session-heading">
        <div><span class="capture-kicker">04 / SESSION PROVENANCE</span><h2>会话来源与连接证据</h2></div>
        <span class="session-total">{{ scanResult?.connections?.length || 0 }} connections · {{ scanResult?.frameErrors || 0 }} skipped frames</span>
      </div>
      <div v-if="scanResult" class="evidence-grid">
        <article class="evidence-item">
          <span>来源目录</span><strong :title="scanResult.directory">{{ scanResult.directory || scanResult.id }}</strong>
        </article>
        <article class="evidence-item">
          <span>启动时间</span><strong>{{ scanResult.startedAt || '—' }}</strong>
        </article>
        <article class="evidence-item">
          <span>协议格式</span><strong>Helper v{{ scanResult.formatVersion }}</strong>
        </article>
        <article class="evidence-item">
          <span>TSDK WASM SHA-256</span><strong :title="scanResult.decoderMeta?.tsdkWasmSha256">{{ scanResult.decoderMeta?.tsdkWasmSha256 ? `${scanResult.decoderMeta.tsdkWasmSha256.slice(0, 16)}…` : '未启用' }}</strong>
        </article>
      </div>
      <div v-if="scanResult?.connections?.length" class="connection-list">
        <div v-for="connection in scanResult.connections" :key="connection.connectionId" class="connection-row">
          <span>连接 #{{ connection.connectionId }}</span><time>{{ connection.timestamp }}</time><span>握手 URL 已省略（不读取 handshakes）</span>
        </div>
      </div>
      <div v-else class="session-blank">
        <i class="i-carbon-document-unknown" /><span>扫描 Helper 会话后显示 connection_id 和抓包时间。</span>
      </div>
    </section>

    <footer class="capture-footer">
      <i class="i-carbon-locked" />仅管理员可见 · 不从 bot WebSocket 流量采集 · 仅依据会话目录内文件离线分析 · Helper 明文握手文件不会被读取
    </footer>
  </main>
</template>

<style scoped>
.capture-page {
  --capture-muted: var(--ui-muted, #718078);
  --capture-accent: var(--ui-primary, #438d63);
  --capture-ink: var(--ui-ink, #24362c);
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding-bottom: 12px;
  color: var(--capture-ink);
}
.capture-hero {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 168px;
  overflow: hidden;
  padding: 26px 32px;
  border: 1px solid color-mix(in srgb, var(--ui-primary, #438d63) 18%, transparent);
  background:
    radial-gradient(
      ellipse at 86% 5%,
      color-mix(in srgb, var(--ui-primary, #438d63) 23%, transparent),
      transparent 36%
    ),
    linear-gradient(120deg, color-mix(in srgb, var(--ui-surface) 94%, #dcefe2), var(--ui-surface));
  box-shadow: var(--ui-shadow-sm, 0 8px 24px rgba(36, 54, 44, 0.06));
}
.capture-hero__copy,
.capture-hero__actions {
  position: relative;
  z-index: 1;
}
.capture-eyebrow,
.capture-kicker {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--capture-accent);
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.14em;
}
.capture-hero h1 {
  margin: 10px 0 7px;
  font-size: clamp(24px, 3vw, 32px);
  font-weight: 800;
  letter-spacing: -0.04em;
}
.capture-hero p,
.capture-description {
  max-width: 720px;
  margin: 0;
  color: var(--capture-muted);
  font-size: 12px;
  line-height: 1.7;
}
.capture-hero__actions {
  display: flex;
  align-items: center;
  gap: 12px;
}
.capture-source {
  max-width: 240px;
  overflow: hidden;
  padding: 8px 11px;
  border-radius: 999px;
  background: var(--ui-surface-strong);
  color: var(--capture-muted);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.capture-source i {
  display: inline-block;
  width: 7px;
  height: 7px;
  margin-right: 7px;
  border-radius: 50%;
  background: #438d63;
}
.capture-orbit {
  position: absolute;
  border: 1px solid color-mix(in srgb, var(--ui-primary, #438d63) 18%, transparent);
  border-radius: 50%;
  pointer-events: none;
}
.capture-orbit--one {
  right: 13%;
  top: -90px;
  width: 310px;
  height: 310px;
}
.capture-orbit--two {
  right: 17%;
  top: -50px;
  width: 230px;
  height: 230px;
}
.capture-metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 13px;
}
.capture-metric {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 16px 18px;
  border: 1px solid var(--ui-border, rgba(70, 100, 80, 0.12));
  background: var(--ui-surface);
  box-shadow: var(--ui-shadow-sm, 0 5px 16px rgba(20, 40, 20, 0.04));
}
.capture-metric > span,
.evidence-item > span {
  color: var(--capture-muted);
  font-size: 11px;
  font-weight: 600;
}
.capture-metric strong {
  font-size: 24px;
  line-height: 1.1;
  letter-spacing: -0.035em;
}
.capture-metric small {
  color: var(--capture-muted);
  font-size: 10px;
}
.capture-columns {
  display: grid;
  grid-template-columns: minmax(350px, 0.88fr) minmax(450px, 1.12fr);
  align-items: stretch;
  gap: 16px;
}
.capture-panel {
  min-width: 0;
  padding: 21px;
  border: 1px solid var(--ui-border, rgba(70, 100, 80, 0.13));
  background: var(--ui-surface);
  box-shadow: var(--ui-shadow-sm, 0 6px 20px rgba(30, 60, 40, 0.05));
}
.capture-section-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}
.capture-section-heading h2 {
  margin: 4px 0 0;
  font-size: 18px;
  font-weight: 750;
  letter-spacing: -0.025em;
}
.capture-icon {
  display: grid;
  width: 39px;
  height: 39px;
  place-items: center;
  border-radius: 13px;
  background: color-mix(in srgb, var(--ui-primary, #438d63) 11%, var(--ui-surface-soft));
  color: var(--capture-accent);
  font-size: 20px;
}
.capture-icon--gold {
  background: rgba(225, 177, 68, 0.14);
  color: #b58119;
}
.capture-description {
  margin: -4px 0 14px;
  font-size: 11px;
}
.capture-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 12px;
}
.capture-field > span {
  color: var(--capture-muted);
  font-size: 11px;
  font-weight: 700;
}
.capture-field-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.source-checklist {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  margin-top: 10px;
}
.source-checklist span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 8px;
  border-radius: 8px;
  background: var(--ui-surface-soft);
  color: var(--capture-muted);
  font-size: 10px;
}
.source-checklist i {
  color: var(--capture-accent);
}
.source-checklist .is-ok {
  background: color-mix(in srgb, #37ad6b 14%, var(--ui-surface-soft));
  color: #216f45;
}
.source-checklist .is-warn {
  background: color-mix(in srgb, #dda640 16%, var(--ui-surface-soft));
  color: #8c5c10;
}
.session-switcher {
  margin-top: 12px;
  padding: 10px;
  border-radius: 10px;
  background: var(--ui-surface-soft);
}
.session-switcher__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  font-size: 10px;
  color: var(--capture-muted);
}
.session-switcher__head button {
  border: 0;
  background: transparent;
  color: var(--capture-accent);
  font-size: 10px;
  cursor: pointer;
}
.session-chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-height: 110px;
  overflow: auto;
}
.session-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 9px;
  border: 1px solid var(--ui-border, rgba(70, 100, 80, 0.14));
  border-radius: 8px;
  background: var(--ui-surface);
  color: var(--capture-ink);
  font-size: 10px;
  cursor: pointer;
}
.session-chip small {
  color: var(--capture-muted);
}
.session-chip.is-active {
  border-color: var(--capture-accent);
  background: color-mix(in srgb, var(--capture-accent) 12%, var(--ui-surface));
  color: var(--capture-accent);
}
.capture-storage {
  margin-top: 14px;
}
.capture-storage > div:first-child {
  display: flex;
  justify-content: space-between;
  font-size: 10px;
}
.capture-progress {
  height: 7px;
  margin: 8px 0;
  border-radius: 999px;
  background: var(--ui-surface-soft);
}
.capture-progress i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #65bc7c, #379b68);
}
.capture-path {
  display: block;
  overflow-wrap: anywhere;
  color: var(--capture-muted);
  font-size: 9px;
  line-height: 1.5;
}
.capture-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 9px;
  margin-top: 14px;
}
.capture-actions :deep(.n-button--primary-type .n-button__content),
.asset-actions :deep(.n-button--primary-type .n-button__content) {
  color: #fff;
}
.capture-notice {
  display: flex;
  gap: 8px;
  margin-top: 14px;
  padding: 10px;
  border-radius: 10px;
  background: color-mix(in srgb, #e7b74c 12%, var(--ui-surface));
  color: var(--capture-muted);
  font-size: 10px;
  line-height: 1.55;
}
.capture-notice i {
  flex: none;
  color: #b58119;
}
.capture-assets {
  display: flex;
  flex-direction: column;
}
.manifest-config {
  margin: 0 0 14px;
  padding: 11px;
  border: 1px solid var(--ui-border, rgba(70, 100, 80, 0.12));
  border-radius: 11px;
  background: var(--ui-surface-soft);
}
.manifest-config h3 {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 11px;
}
.manifest-config h3 i {
  color: var(--capture-accent);
}
.manifest-config p {
  margin: 6px 0 10px;
  color: var(--capture-muted);
  font-size: 10px;
  line-height: 1.5;
}
.manifest-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 10px;
}
.manifest-grid .capture-field:first-child {
  grid-column: 1 / -1;
}
.manifest-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 10px;
}
.manifest-actions > span,
.manifest-proof small {
  color: var(--capture-muted);
  font-size: 10px;
}
.manifest-proof {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 8px;
  overflow-wrap: anywhere;
}
.activity-summary {
  margin-bottom: 12px;
  padding: 11px;
  border-radius: 11px;
  background: color-mix(in srgb, var(--ui-primary-soft) 42%, var(--ui-surface-soft));
}
.activity-summary__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--capture-muted);
  font-size: 10px;
}
.activity-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--capture-accent);
  font-size: 11px;
  font-weight: 750;
}
.activity-id-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}
.activity-id-chip {
  padding: 4px 7px;
  border-radius: 7px;
  background: var(--ui-surface);
  color: var(--capture-ink);
  font:
    10px ui-monospace,
    monospace;
}
.asset-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin: 12px 0;
}
.asset-actions > span {
  color: var(--capture-muted);
  font-size: 10px;
}
.capture-empty {
  display: flex;
  min-height: 132px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 14px;
  text-align: center;
  border: 1px dashed var(--ui-border, rgba(70, 100, 80, 0.17));
  border-radius: 13px;
  background: color-mix(in srgb, var(--ui-surface-soft) 55%, transparent);
}
.capture-empty__icon {
  display: grid;
  width: 36px;
  height: 36px;
  place-items: center;
  border-radius: 12px;
  background: var(--ui-surface);
  color: var(--capture-accent);
  font-size: 18px;
}
.capture-empty strong {
  margin-top: 8px;
  font-size: 12px;
}
.capture-empty p {
  max-width: 380px;
  margin: 5px 0 0;
  color: var(--capture-muted);
  font-size: 10px;
  line-height: 1.6;
}
.asset-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin-top: 4px;
}
.asset-list--downloaded {
  max-height: 200px;
  overflow: auto;
}
.asset-row {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 9px;
  border: 1px solid var(--ui-border, rgba(70, 100, 80, 0.1));
  border-radius: 11px;
  background: var(--ui-surface-soft);
}
.asset-thumb {
  display: grid;
  width: 31px;
  height: 31px;
  flex: none;
  place-items: center;
  border-radius: 9px;
  background: var(--ui-surface);
  color: var(--capture-accent);
}
.asset-copy {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 3px;
}
.asset-copy strong {
  font-size: 10px;
}
.asset-copy > span {
  overflow: hidden;
  color: var(--capture-muted);
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.asset-copy code,
.asset-copy em {
  color: var(--capture-muted);
  font-size: 9px;
  font-style: normal;
}
.asset-copy em {
  color: #bd7d30;
}
.asset-status {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #37ad6b;
}
.asset-status.is-pending {
  background: #dda640;
}
.activity-row {
  overflow: hidden;
  border: 1px solid var(--ui-border, rgba(70, 100, 80, 0.11));
  border-radius: 11px;
  background: var(--ui-surface-soft);
}
.activity-row__toggle {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  padding: 10px;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.activity-row__toggle strong {
  flex: 1;
  font-size: 11px;
}
.activity-method {
  padding: 4px 7px;
  border-radius: 6px;
  background: var(--ui-surface);
  color: var(--capture-accent);
  font-size: 10px;
  font-weight: 700;
}
.activity-seq {
  color: var(--capture-muted);
  font:
    10px ui-monospace,
    monospace;
}
.session-chevron {
  color: var(--capture-muted);
  transition: transform 0.18s;
}
.session-chevron.rotated {
  transform: rotate(180deg);
}
.activity-detail {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 0 10px 11px;
}
.activity-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  color: var(--capture-muted);
  font-size: 10px;
}
.activity-meta code {
  padding: 3px 7px;
  border-radius: 6px;
  background: var(--ui-surface-strong);
  font-size: 10px;
}
.link-jump {
  margin-left: auto;
  padding: 3px 8px;
  border: 1px solid color-mix(in srgb, var(--capture-accent) 40%, transparent);
  border-radius: 6px;
  background: var(--ui-surface);
  color: var(--capture-accent);
  font-size: 10px;
  cursor: pointer;
}
.resource-block {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 9px;
  border-radius: 9px;
  background: var(--ui-surface);
}
.resource-block h3 {
  margin: 0;
  color: var(--capture-muted);
  font-size: 10px;
}
.resource-block a,
.resource-block > code {
  overflow-wrap: anywhere;
  color: var(--capture-accent);
  font-size: 10px;
}
.activity-detail details {
  font-size: 10px;
}
.activity-detail summary {
  color: var(--capture-muted);
  cursor: pointer;
}
.activity-detail pre,
.inspector-block pre {
  max-height: 260px;
  overflow: auto;
  padding: 10px;
  border-radius: 8px;
  background: var(--ui-surface-strong);
  font:
    10px/1.5 ui-monospace,
    monospace;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

/* Workbench styles */
.capture-evidence-board {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.workbench-head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.evidence-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  border-bottom: 1px solid var(--ui-border, rgba(70, 100, 80, 0.12));
  padding-bottom: 10px;
}
.evidence-tab {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 7px 12px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: var(--ui-surface-soft);
  color: var(--capture-muted);
  font-size: 12px;
  font-weight: 650;
  cursor: pointer;
}
.evidence-tab b {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ui-surface);
  font-size: 10px;
}
.evidence-tab.is-active {
  border-color: color-mix(in srgb, var(--capture-accent) 45%, transparent);
  background: color-mix(in srgb, var(--capture-accent) 12%, var(--ui-surface));
  color: var(--capture-accent);
}
.workbench-split {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}
.workbench-split.has-drawer {
  grid-template-columns: minmax(0, 1.35fr) minmax(320px, 0.85fr);
}
.workbench-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.filter-search {
  flex: 1 1 240px;
  min-width: 180px;
}
.filter-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--capture-muted);
  cursor: pointer;
}
.filter-select {
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--ui-border, rgba(70, 100, 80, 0.18));
  border-radius: 7px;
  background: var(--ui-surface);
  color: var(--capture-ink);
  font-size: 11px;
}
.evidence-rule-note {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--ui-surface-soft);
  color: var(--capture-muted);
  font-size: 10px;
}
.evidence-table-wrap {
  overflow-x: auto;
  border: 1px solid var(--ui-border, rgba(70, 100, 80, 0.12));
  border-radius: 10px;
}
.evidence-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11px;
}
.evidence-table th {
  padding: 9px 10px;
  text-align: left;
  background: var(--ui-surface-soft);
  color: var(--capture-muted);
  font-size: 10px;
  font-weight: 700;
  white-space: nowrap;
}
.evidence-table td {
  padding: 9px 10px;
  border-top: 1px solid var(--ui-border, rgba(70, 100, 80, 0.08));
  vertical-align: top;
}
.evidence-table tr.is-yshf {
  background: color-mix(in srgb, #e7b74c 8%, transparent);
}
.evidence-table tr.is-warn {
  background: color-mix(in srgb, #c8523d 6%, transparent);
}
.evidence-table tr.clickable-row {
  cursor: pointer;
}
.evidence-table tr.clickable-row:hover {
  background: color-mix(in srgb, var(--capture-accent) 7%, transparent);
}
.evidence-table tr.is-selected {
  background: color-mix(in srgb, var(--capture-accent) 13%, transparent);
}
.col-frames,
.col-seq,
.col-status {
  white-space: nowrap;
}
.frame-pair-links {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.pair-arrow {
  color: var(--capture-muted);
}
.frame-pill {
  padding: 2px 7px;
  border: 1px solid transparent;
  border-radius: 6px;
  font:
    10px ui-monospace,
    monospace;
  cursor: pointer;
}
.frame-pill.is-req {
  background: rgba(54, 128, 189, 0.12);
  border-color: rgba(54, 128, 189, 0.3);
  color: #206299;
}
.frame-pill.is-resp {
  background: rgba(55, 173, 107, 0.13);
  border-color: rgba(55, 173, 107, 0.3);
  color: #1f7646;
}
.frame-pill.is-notify {
  background: rgba(216, 165, 68, 0.16);
  border-color: rgba(216, 165, 68, 0.35);
  color: #8c5c10;
}
.frame-pill.is-neutral {
  background: var(--ui-surface-soft);
  border-color: var(--ui-border, rgba(70, 100, 80, 0.16));
  color: var(--capture-ink);
}
.frame-pill.is-miss {
  background: var(--ui-surface-soft);
  color: var(--capture-muted);
  cursor: default;
}
.interleave-tag,
.latency-tag,
.time-mini,
.rpc-full,
.decode-mini {
  display: block;
  margin-top: 3px;
  color: var(--capture-muted);
  font-size: 9px;
}
.interleave-tag {
  color: #a96d14;
}
.col-seq code,
.frame-file {
  font:
    11px ui-monospace,
    monospace;
}
.col-seq small,
.col-frames small {
  display: block;
  color: var(--capture-muted);
  font-size: 9px;
}
.rpc-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.method-link {
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--capture-accent);
  font-weight: 700;
  font-size: 11px;
  cursor: pointer;
  text-decoration: underline;
}
.cmd-badge {
  padding: 2px 6px;
  border-radius: 6px;
  background: rgba(216, 165, 68, 0.18);
  color: #8c5c10;
  font:
    10px ui-monospace,
    monospace;
  font-weight: 700;
}
.status-badge,
.code-badge,
.roundtrip-badge,
.unknown-badge,
.kind-pill {
  display: inline-block;
  margin-right: 4px;
  padding: 2px 6px;
  border-radius: 6px;
  font-size: 9px;
  font-weight: 700;
}
.status-badge.is-ok,
.code-badge.is-ok,
.roundtrip-badge {
  background: rgba(55, 173, 107, 0.14);
  color: #1f7646;
}
.status-badge.is-warn,
.unknown-badge {
  background: rgba(221, 166, 64, 0.2);
  color: #8c5c10;
}
.code-badge.is-err,
.err-count {
  background: rgba(190, 80, 60, 0.15);
  color: #a13e30;
}
.kind-pill.is-request {
  background: rgba(54, 128, 189, 0.12);
  color: #206299;
}
.kind-pill.is-response {
  background: rgba(55, 173, 107, 0.14);
  color: #1f7646;
}
.kind-pill.is-notify {
  background: rgba(216, 165, 68, 0.18);
  color: #8c5c10;
}
.kind-pill.is-unknown {
  background: var(--ui-surface-soft);
  color: var(--capture-muted);
}
.col-summary {
  min-width: 220px;
}
.summary-line {
  display: flex;
  align-items: baseline;
  gap: 6px;
  line-height: 1.5;
}
.summary-line em {
  flex: none;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--ui-surface-soft);
  color: var(--capture-muted);
  font-style: normal;
  font-size: 9px;
}
.summary-muted {
  color: var(--capture-muted);
  font-size: 10px;
}
.nearby-notify-list,
.sample-frame-list {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 5px;
}
.notify-hint-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border: 1px dashed rgba(216, 165, 68, 0.5);
  border-radius: 6px;
  background: rgba(216, 165, 68, 0.1);
  color: #8c5c10;
  font-size: 9px;
  cursor: pointer;
}
.notify-hint-chip em {
  font-style: normal;
  color: var(--capture-ink);
}
.decode-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-bottom: 3px;
}
.pager-bar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  font-size: 11px;
  color: var(--capture-muted);
}

/* Frame Inspector */
.frame-inspector {
  position: sticky;
  top: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid color-mix(in srgb, var(--capture-accent) 28%, var(--ui-border, rgba(70, 100, 80, 0.16)));
  border-radius: 12px;
  background: var(--ui-surface-soft);
  max-height: calc(100vh - 80px);
  overflow: auto;
}
.inspector-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.inspector-head h3 {
  margin: 3px 0 0;
  font:
    700 14px ui-monospace,
    monospace;
}
.inspector-close {
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  border: 1px solid var(--ui-border, rgba(70, 100, 80, 0.18));
  border-radius: 8px;
  background: var(--ui-surface);
  color: var(--capture-muted);
  cursor: pointer;
}
.inspector-meta-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px;
}
.inspector-meta-grid > div {
  padding: 7px 9px;
  border-radius: 8px;
  background: var(--ui-surface);
  min-width: 0;
}
.inspector-meta-grid span {
  display: block;
  color: var(--capture-muted);
  font-size: 9px;
}
.inspector-meta-grid strong {
  display: block;
  margin-top: 2px;
  font-size: 10px;
  overflow-wrap: anywhere;
}
.inspector-pair-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--ui-surface);
  font-size: 10px;
  color: var(--capture-muted);
}
.inspector-hashes {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 7px 9px;
  border-radius: 8px;
  background: var(--ui-surface);
  font-size: 9px;
  color: var(--capture-muted);
  overflow-wrap: anywhere;
}
.inspector-block h4,
.inspector-block summary {
  margin: 0 0 6px;
  font-size: 11px;
  font-weight: 700;
  color: var(--capture-ink);
  cursor: pointer;
}
.inspector-note {
  margin: 0;
  font-size: 10px;
  color: var(--capture-muted);
  line-height: 1.5;
}
.inspector-loading {
  font-size: 10px;
  color: var(--capture-accent);
}
.inspector-warn {
  padding: 7px 9px;
  border-radius: 8px;
  background: rgba(190, 80, 60, 0.1);
  color: #a13e30;
  font-size: 10px;
}

.capture-sessions {
  padding: 20px;
}
.capture-session-heading {
  margin-bottom: 12px;
}
.session-total {
  color: var(--capture-muted);
  font-size: 10px;
}
.evidence-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 9px;
}
.evidence-item {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 5px;
  padding: 10px;
  border-radius: 10px;
  background: var(--ui-surface-soft);
}
.evidence-item strong {
  overflow: hidden;
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.connection-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 10px;
}
.connection-row {
  display: flex;
  gap: 14px;
  padding: 8px 10px;
  border-radius: 9px;
  background: var(--ui-surface-soft);
  color: var(--capture-muted);
  font-size: 10px;
}
.connection-row span:first-child {
  color: var(--capture-accent);
  font-weight: 700;
}
.connection-row time {
  flex: 1;
}
.session-blank {
  display: flex;
  min-height: 76px;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--capture-muted);
  font-size: 11px;
  text-align: center;
}
.session-blank i {
  font-size: 19px;
}
.capture-error {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 11px 14px;
  border: 1px solid rgba(190, 80, 60, 0.2);
  border-radius: 12px;
  background: rgba(190, 80, 60, 0.08);
  color: #a13e30;
  font-size: 11px;
}
.capture-error button {
  margin-left: auto;
  border: 0;
  background: transparent;
  color: inherit;
  text-decoration: underline;
  cursor: pointer;
}
.capture-footer {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: var(--capture-muted);
  font-size: 10px;
}
.dark .capture-hero {
  background:
    radial-gradient(ellipse at 86% 5%, rgba(67, 141, 99, 0.2), transparent 36%),
    linear-gradient(120deg, #1e2923, #1a1f25);
}
@media (max-width: 1100px) {
  .workbench-split.has-drawer {
    grid-template-columns: 1fr;
  }
  .frame-inspector {
    position: static;
    max-height: none;
  }
}
@media (max-width: 900px) {
  .capture-columns {
    grid-template-columns: 1fr;
  }
  .evidence-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 640px) {
  .capture-page {
    gap: 12px;
  }
  .capture-hero {
    min-height: 0;
    align-items: flex-start;
    flex-direction: column;
    gap: 16px;
    padding: 20px;
  }
  .capture-hero__actions {
    width: 100%;
    justify-content: space-between;
  }
  .capture-metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .capture-panel {
    padding: 15px;
  }
  .capture-actions {
    align-items: stretch;
    flex-direction: column;
  }
  .inspector-meta-grid {
    grid-template-columns: 1fr;
  }
}
@media (prefers-reduced-motion: reduce) {
  .capture-progress i,
  .session-chevron {
    transition: none;
  }
}
</style>
