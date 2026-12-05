import { reactive } from 'vue'

export const GIFT_CODE_PRESETS = [
  '一起玩才MOREFUN',
  '来农场领金魔方',
  '来魔方转一转',
  '魔方16岁生日快乐',
  '魔方16周年感恩有你',
] as const
export const GIFT_CODE_REQUEST_TIMEOUT = 60000

export type GiftCodeStatus = 'submitting' | 'confirmed' | 'unconfirmed' | 'failed'
export interface GiftCodeMail {
  id: string
  title: string
  sentAt?: string | number
}
export interface GiftCodeRecord {
  id: string
  code: string
  status: GiftCodeStatus
  message: string
  startedAt: number
  finishedAt?: number
  mail?: GiftCodeMail
  confirmationSource?: 'notification' | 'mailbox'
}
export interface GiftCodeAccountState {
  draft: string
  history: GiftCodeRecord[]
}
export interface GiftCodeRequestOptions {
  headers: { 'x-account-id': string }
  timeout: number
  signal: AbortSignal
  skipErrorToast: true
}
interface GiftCodeControllerOptions {
  post: (url: string, body: { code: string }, options: GiftCodeRequestOptions) => Promise<{ data: unknown }>
  errorMessage: (error: unknown, fallback: string) => string
  now?: () => number
}

export function giftCodeAccountHint(accountId: string, running: boolean) {
  if (!accountId)
    return '请先选择账号，再提交兑换口令。'
  if (!running)
    return '当前账号未运行，请先启动账号后再兑换。'
  return ''
}

export function isUncertainGiftCodeError(error: unknown, message: string) {
  const candidate = error as any
  const transportCode = String(candidate?.code || '')
  return /ECONNABORTED|ETIMEDOUT|ERR_NETWORK|ERR_CANCELED|ECONNRESET|EPIPE/i.test(transportCode)
    || /timed?\s*out|network\s*error|socket|connection\s*(?:closed|reset|lost)|aborted|超时|连接.*(?:中断|关闭|重置|断开)|网络.*(?:中断|错误)|等待中断/i.test(message)
}

export function createGiftCodeController(options: GiftCodeControllerOptions) {
  const state = reactive({
    accountId: '',
    running: false,
    open: false,
    busy: false,
    validationError: '',
    accounts: new Map<string, GiftCodeAccountState>(),
  })
  const now = options.now || Date.now
  let generation = 0
  let serial = 0
  let pending: { accountId: string, record: GiftCodeRecord, abort: AbortController } | null = null

  function currentAccount() {
    return state.accounts.get(state.accountId) || null
  }

  function invalidate(message: string) {
    generation++
    if (pending) {
      pending.record.status = 'unconfirmed'
      pending.record.message = message
      pending.record.finishedAt = now()
      pending.abort.abort()
      pending = null
    }
    state.busy = false
    state.validationError = ''
  }

  function selectAccount(accountId: string, running: boolean) {
    const id = String(accountId || '')
    if (state.accountId !== id) {
      invalidate('账号已切换，原兑换结果待确认。请先核对该账号的游戏邮箱，再决定是否重试。')
      state.accountId = id
    }
    else if (state.running && !running) {
      invalidate('账号已停止，兑换结果待确认。请先核对游戏邮箱，再决定是否重试。')
    }
    state.running = running === true
    if (id && !state.accounts.has(id))
      state.accounts.set(id, { draft: '', history: [] })
  }

  function activate(accountId: string, running: boolean) {
    selectAccount(accountId, running)
    state.open = true
  }

  function close() {
    invalidate('已离开兑换页，服务端可能已提交。结果待确认，请先核对游戏邮箱，再决定是否重试。')
    state.open = false
  }

  function setCode(code: string) {
    const account = currentAccount()
    if (account && !state.busy) {
      account.draft = code
      state.validationError = ''
    }
  }

  function latestForCode(code: string) {
    const normalized = code.trim()
    return currentAccount()?.history.find(record => record.code === normalized) || null
  }

  async function submit(allowUnconfirmedRetry = false): Promise<GiftCodeStatus | 'blocked' | 'stale'> {
    if (!state.open || state.busy)
      return 'blocked'
    const hint = giftCodeAccountHint(state.accountId, state.running)
    if (hint) {
      state.validationError = hint
      return 'blocked'
    }
    const account = currentAccount()!
    const code = account.draft.trim()
    if (!code) {
      state.validationError = '请输入兑换口令，或选择一个快速口令。'
      return 'blocked'
    }
    if (account.history.some(record => record.code === code && record.status === 'confirmed')) {
      state.validationError = '该口令已确认收到奖励邮件，请勿重复提交。'
      return 'blocked'
    }
    if (!allowUnconfirmedRetry && account.history.some(record => record.code === code && record.status === 'unconfirmed')) {
      state.validationError = '该口令有待确认记录，请先核对游戏邮箱，再确认是否重新提交。'
      return 'blocked'
    }

    const accountId = state.accountId
    const version = ++generation
    const abort = new AbortController()
    const startedAt = now()
    account.history.unshift({ id: `${startedAt}-${++serial}`, code, status: 'submitting', message: '正在提交口令并等待奖励邮件确认…', startedAt })
    account.history.splice(20)
    const record = account.history[0]!
    pending = { accountId, record, abort }
    state.busy = true
    state.validationError = ''
    const isCurrent = () => state.open && version === generation && state.accountId === accountId && pending?.record.id === record.id

    try {
      const response = await options.post('/api/plugins/gift-code/redeem', { code }, {
        headers: { 'x-account-id': accountId },
        timeout: GIFT_CODE_REQUEST_TIMEOUT,
        signal: abort.signal,
        skipErrorToast: true,
      })
      if (!isCurrent())
        return 'stale'
      const envelope = response.data as any
      if (envelope?.ok === false) {
        const message = options.errorMessage(envelope, '兑换失败，请核对口令后再试。')
        record.status = isUncertainGiftCodeError(envelope, message) ? 'unconfirmed' : 'failed'
        record.message = record.status === 'unconfirmed'
          ? '请求等待中断，服务端可能已提交。请先核对游戏邮箱，再决定是否重试。'
          : message
      }
      else {
        const data = envelope?.data
        const mail = data?.mail
        const validCode = data?.code === code
        const validMail = typeof mail?.id === 'string' && !!mail.id.trim() && typeof mail?.title === 'string' && !!mail.title.trim()
        if (envelope?.ok === true && validCode && data.status === 'confirmed' && validMail) {
          record.status = 'confirmed'
          record.message = '已确认收到口令奖励邮件，附件领取状态请以游戏邮箱为准。'
          record.mail = {
            id: mail.id,
            title: mail.title,
            ...((typeof mail.sentAt === 'number' || typeof mail.sentAt === 'string') ? { sentAt: mail.sentAt } : {}),
          }
          if (data.confirmationSource === 'notification' || data.confirmationSource === 'mailbox')
            record.confirmationSource = data.confirmationSource
        }
        else {
          record.status = 'unconfirmed'
          record.message = envelope?.ok === true && validCode && data.status === 'unconfirmed' && typeof data.message === 'string' && data.message.trim()
            ? data.message
            : '已收到响应，但奖励邮件证据尚未确认。请核对游戏邮箱，再决定是否重试。'
        }
      }
      record.finishedAt = now()
      return record.status
    }
    catch (cause) {
      if (!isCurrent())
        return 'stale'
      const responseData = (cause as any)?.response?.data
      const message = options.errorMessage(cause, '兑换失败，请核对口令后再试。')
      if (responseData?.ok === false && !isUncertainGiftCodeError(cause, message)) {
        record.status = 'failed'
        record.message = message
      }
      else {
        record.status = 'unconfirmed'
        record.message = '请求等待中断，服务端可能已提交。请先核对游戏邮箱，再决定是否重试。'
      }
      record.finishedAt = now()
      return record.status
    }
    finally {
      if (isCurrent()) {
        pending = null
        state.busy = false
      }
    }
  }

  return { state, currentAccount, selectAccount, activate, close, setCode, latestForCode, submit }
}
