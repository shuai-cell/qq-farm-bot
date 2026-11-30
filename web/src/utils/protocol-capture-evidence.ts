export interface FrameWireField {
  field: number
  wire: number
  value?: string
  byteLength?: number
  sha256?: string
  textPreview?: string
  nested?: FrameWireField[]
  parseError?: string
  depthLimit?: boolean
}

export interface FrameRecord {
  sequence: number
  connectionId: number
  timestampMs: number
  timestamp: string
  direction: string
  file: string
  frameBytes: number
  rawSha256: string
  messageType: number
  kind: 'request' | 'response' | 'notify' | 'unknown'
  service: string
  method: string
  rpcKey: string
  eventName: string
  clientSeq: string
  serverSeq: string
  errorCode: string
  errorMessage: string
  cmd: number | null
  cmdLabel: string
  activityId: string
  protobufType: string
  bodyBytes: number
  bodySha256: string
  tsdkStatus: string
  tsdkRoundtripIdentical: boolean | null
  decodeStatus: string
  decodeError?: string
  unknownFields: number[]
  reencodedIdentical: boolean | null
  summary: string
  bodyWire: FrameWireField[]
  decoded: any
  isNoise: boolean
  isYshf: boolean
  detailedWireFields?: FrameWireField[]
}

export interface RpcPairSide {
  sequence: number
  file: string
  service: string
  method: string
  timestamp: string
  bodyBytes: number
  bodySha256: string
  protobufType: string
  tsdkStatus?: string
  tsdkRoundtripIdentical?: boolean | null
  errorCode?: string
  errorMessage?: string
  decodeStatus: string
  unknownFields: number[]
  reencodedIdentical: boolean | null
  summary: string
}

export interface NearbyNotificationHint {
  sequence: number
  file: string
  eventName: string
  summary: string
  decodeStatus: string
}

export interface RpcPairRecord {
  id: string
  connectionId: number
  clientSeq: string
  status: 'paired' | 'request-only' | 'response-only' | 'ambiguous' | 'service-method-mismatch' | 'missing-client-seq'
  service: string
  method: string
  rpcKey: string
  cmd: number | null
  cmdLabel: string
  activityId: string
  errorCode: string
  errorMessage: string
  latencyMs: number | null
  interleavedCount: number
  isNoise: boolean
  isYshf: boolean
  requestSummary: string
  responseSummary: string
  request: RpcPairSide | null
  response: RpcPairSide | null
  nearbyNotifications: NearbyNotificationHint[]
  candidateFrames?: Array<{ sequence: number, file: string, messageType: number, service: string, method: string }>
  sortOrder: number
}

export interface NotificationRecord {
  sequence: number
  connectionId: number
  timestamp: string
  timestampMs: number
  file: string
  eventName: string
  protobufType: string
  decodeStatus: string
  summary: string
  bodyBytes: number
  bodySha256: string
  decoded: any
  bodyWire: FrameWireField[]
  unknownFields: number[]
  reencodedIdentical: boolean | null
}

export interface MethodSummaryRow {
  rpcKey: string
  service: string
  method: string
  cmd: number | null
  cmdLabel: string
  requestCount: number
  responseCount: number
  pairedCount: number
  errorCount: number
  decodedCount: number
  isNoise: boolean
  isYshf: boolean
  sampleClientSeqs: string[]
  sampleFrames: number[]
}

export interface FrameStats {
  total: number
  requests: number
  responses: number
  notifications: number
  unknown: number
  pairedCalls: number
  unpairedCalls: number
  ambiguousCalls: number
  decodedFrames: number
  tsdkDecryptedRequests: number
  yshfCalls: number
  businessCalls: number
  gatewayErrors: number
}

export interface DecoderMeta {
  tsdkAvailable: boolean
  tsdkPlatform: string
  tsdkWasmSha256: string
  tsdkError: string
  sourcePolicy: string
}

export interface PairFilterOptions {
  keyword: string
  hideNoise: boolean
  yshfOnly: boolean
  status: string
}

export interface FrameFilterOptions {
  keyword: string
  hideNoise: boolean
  kind: string
  decodeStatus: string
}

export function formatFrameSeq(sequence: number): string {
  return String(sequence).padStart(6, '0')
}

export function shortRpcName(service: string, method: string): string {
  const shortService = service.split('.').pop() || service
  return method ? `${shortService}.${method}` : shortService || '—'
}

export function shortEventName(eventName: string): string {
  const parts = String(eventName || '').split('.')
  return parts.length >= 2 ? `${parts[parts.length - 2]}.${parts[parts.length - 1]}` : (eventName || '—')
}

export function pairStatusLabel(status: RpcPairRecord['status']): string {
  switch (status) {
    case 'paired': return '已配对'
    case 'request-only': return '仅请求'
    case 'response-only': return '仅响应'
    case 'ambiguous': return '序号歧义'
    case 'service-method-mismatch': return '服务方法不匹配'
    case 'missing-client-seq': return '缺少 client_seq'
    default: return status
  }
}

export function decodeStatusLabel(status: string): string {
  switch (status) {
    case 'decoded-tsdk-protobuf': return 'TSDK 解密 + Protobuf'
    case 'decoded-protobuf': return 'Protobuf 明文'
    case 'decoded-empty': return '空消息已匹配'
    case 'empty-body': return '空 Body'
    case 'wire-only': return 'Wire 摘要（缺类型定义）'
    case 'request-body-transformed-or-opaque': return '请求体不可解码/未匹配'
    case 'gateway-error': return '网关错误'
    case 'protobuf-decode-failed': return 'Protobuf 解码失败'
    case 'event-decode-failed': return 'Event 解码失败'
    case 'gate-decode-failed': return 'Gate 帧解码失败'
    default: return status || '仅元数据'
  }
}

export function filterRpcPairs(pairs: RpcPairRecord[], options: PairFilterOptions): RpcPairRecord[] {
  const needle = options.keyword.trim().toLowerCase()
  return pairs.filter((pair) => {
    if (options.hideNoise && pair.isNoise)
      return false
    if (options.yshfOnly && !pair.isYshf)
      return false
    if (options.status && options.status !== 'all') {
      if (options.status === 'unpaired' && pair.status === 'paired')
        return false
      if (options.status === 'errors' && Number(pair.errorCode || 0) === 0)
        return false
      if (options.status !== 'unpaired' && options.status !== 'errors' && pair.status !== options.status)
        return false
    }
    if (!needle)
      return true
    const haystack = [
      pair.clientSeq,
      pair.rpcKey,
      pair.cmd != null ? `cmd ${pair.cmd} cmd${pair.cmd}` : '',
      pair.cmdLabel,
      pair.activityId,
      pair.request?.file || '',
      pair.response?.file || '',
      pair.request ? formatFrameSeq(pair.request.sequence) : '',
      pair.response ? formatFrameSeq(pair.response.sequence) : '',
      pair.requestSummary,
      pair.responseSummary,
    ].join(' ').toLowerCase()
    return haystack.includes(needle)
  })
}

export function filterFrames(frames: FrameRecord[], options: FrameFilterOptions): FrameRecord[] {
  const needle = options.keyword.trim().toLowerCase()
  return frames.filter((frame) => {
    if (options.hideNoise && frame.isNoise)
      return false
    if (options.kind && options.kind !== 'all' && frame.kind !== options.kind)
      return false
    if (options.decodeStatus && options.decodeStatus !== 'all') {
      if (options.decodeStatus === 'decoded' && !['decoded-protobuf', 'decoded-tsdk-protobuf', 'decoded-empty'].includes(frame.decodeStatus))
        return false
      if (options.decodeStatus === 'non-decoded' && ['decoded-protobuf', 'decoded-tsdk-protobuf', 'decoded-empty'].includes(frame.decodeStatus))
        return false
      if (options.decodeStatus !== 'decoded' && options.decodeStatus !== 'non-decoded' && frame.decodeStatus !== options.decodeStatus)
        return false
    }
    if (!needle)
      return true
    const haystack = [
      frame.file,
      formatFrameSeq(frame.sequence),
      String(frame.sequence),
      frame.clientSeq,
      frame.rpcKey,
      frame.eventName,
      frame.protobufType,
      frame.cmd != null ? `cmd ${frame.cmd} cmd${frame.cmd}` : '',
      frame.cmdLabel,
      frame.summary,
    ].join(' ').toLowerCase()
    return haystack.includes(needle)
  })
}

export function buildEvidenceMarkdown(sessionId: string, pairs: RpcPairRecord[], notifications: NotificationRecord[]): string {
  const lines = [
    `## 抓包帧与调用证据（${sessionId}）`,
    '',
    '请求和响应按 `client_seq` 配对，不按相邻帧猜测；通知帧按原始序号独立记录。',
    '',
    '| 请求 → 响应帧 | client_seq | 状态 | RPC / 命令 | 网关码 | 解码与用途摘要 |',
    '|---|---:|---|---|---:|---|',
  ]
  const timeline: Array<{ order: number, line: string }> = []
  for (const pair of pairs) {
    const reqPart = pair.request ? formatFrameSeq(pair.request.sequence) : '—'
    const respPart = pair.response ? formatFrameSeq(pair.response.sequence) : '—'
    const rpcLabel = pair.cmd != null ? `${shortRpcName(pair.service, pair.method)} cmd ${pair.cmd}${pair.cmdLabel ? ` (${pair.cmdLabel})` : ''}` : shortRpcName(pair.service, pair.method)
    const detail = [pair.requestSummary, pair.responseSummary].filter(Boolean).join(' → ') || `${pair.request?.decodeStatus || ''} / ${pair.response?.decodeStatus || ''}`
    const interleaveNote = pair.interleavedCount > 0 ? `（中间穿插 ${pair.interleavedCount} 帧）` : ''
    timeline.push({
      order: pair.sortOrder,
      line: `| ${reqPart} → ${respPart} | ${pair.clientSeq} | ${pairStatusLabel(pair.status)} | ${rpcLabel} | ${pair.errorCode} | ${detail}${interleaveNote} |`,
    })
  }
  for (const notify of notifications) {
    timeline.push({
      order: notify.sequence,
      line: `| ${formatFrameSeq(notify.sequence)}，通知 | — | 服务端推送 | ${shortEventName(notify.eventName)} | 0 | ${notify.summary || decodeStatusLabel(notify.decodeStatus)} |`,
    })
  }
  timeline.sort((a, b) => a.order - b.order)
  for (const item of timeline) lines.push(item.line)
  return lines.join('\n')
}
