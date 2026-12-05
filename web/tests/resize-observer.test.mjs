import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')

function transpile(path) {
  return ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
}

const helpers = {}
// eslint-disable-next-line no-new-func
new Function('exports', transpile('../src/utils/resize-observer.ts'))(helpers)
const { createResizeObserverFrame, isResizeObserverLoopNotification, syncScrollbarWidth } = helpers
const notifications = [
  'ResizeObserver loop completed with undelivered notifications.',
  'ResizeObserver loop limit exceeded',
]
const nativeEvent = message => ({ type: 'error', message, error: null })

function errorHandlers() {
  const toasts = []
  const logs = []
  const listeners = new Map()
  const app = { config: {}, use() {}, mount() {} }
  const window = { addEventListener: (type, handler) => listeners.set(type, handler) }
  const imports = {
    'pinia': { createPinia: () => ({}) },
    'vue': { createApp: () => app },
    '@/api': { getApiErrorMessage: (value, fallback) => value?.message || (typeof value === 'string' ? value : fallback) },
    '@/stores/toast': { useToastStore: () => ({ error: message => toasts.push(message) }) },
    '@/utils/resize-observer': helpers,
  }
  // Run the actual application entry; only startup dependencies and I/O are fixtures.
  // eslint-disable-next-line no-new-func
  new Function('require', 'exports', 'window', 'console', transpile('../src/main.ts'))(
    id => imports[id] || {},
    {},
    window,
    { error: (...args) => logs.push(args) },
  )
  return { vue: app.config.errorHandler, reject: listeners.get('unhandledrejection'), window, toasts, logs }
}

function animationFrames() {
  let nextId = 0
  const pending = new Map()
  const cancelled = []
  return {
    pending,
    cancelled,
    requestAnimationFrame(callback) {
      const id = nextId++
      pending.set(id, callback)
      return id
    },
    cancelAnimationFrame(id) {
      cancelled.push({ id, callback: pending.get(id) })
      pending.delete(id)
    },
    flush() {
      const callbacks = [...pending.values()]
      pending.clear()
      for (const callback of callbacks)
        callback(0)
    },
  }
}

function scrollbarElement() {
  const properties = new Map()
  const writes = []
  const style = {
    getPropertyValue: name => properties.get(name) || '',
    setProperty(name, value) {
      properties.set(name, value)
      writes.push([name, value])
    },
  }
  return { element: { offsetWidth: 300, clientWidth: 285, parentElement: { style } }, writes }
}

test('only the two complete native ErrorEvent notifications match', () => {
  for (const message of notifications) {
    assert.equal(isResizeObserverLoopNotification(nativeEvent(message)), true)
    assert.equal(isResizeObserverLoopNotification({ ...nativeEvent(message), error: undefined }), true)
    // An actual exception or bare rejection is still an application error, even with identical text.
    for (const value of [message, new Error(message), new TypeError(message), { message }, { ...nativeEvent(message), error: new Error(message) }])
      assert.equal(isResizeObserverLoopNotification(value), false)
    assert.equal(isResizeObserverLoopNotification({ ...nativeEvent(message), type: 'unhandledrejection' }), false)
    for (const other of [`Uncaught Error: ${message}`, `${message} in plugin parser`, ` ${message}`, `${message} `])
      assert.equal(isResizeObserverLoopNotification(nativeEvent(other)), false)
  }
  for (const value of [null, undefined, false, 0, {}, nativeEvent('ResizeObserver loop'), nativeEvent('ResizeObserver loop limit exceeded.'), nativeEvent('ResizeObserver loop completed with undelivered notifications')])
    assert.equal(isResizeObserverLoopNotification(value), false)
})

test('Vue, window and unhandled handlers share the native notification filter', () => {
  const handlers = errorHandlers()
  let prevented = 0
  for (const message of notifications) {
    assert.equal(handlers.window.onerror(message, '', 0, 0, null), true)
    assert.equal(handlers.window.onerror(message, '', 0, 0, undefined), true)
    handlers.vue(nativeEvent(message), null, 'fixture')
    handlers.reject({ reason: nativeEvent(message), preventDefault: () => prevented++ })
  }
  assert.equal(prevented, notifications.length)
  assert.deepEqual(handlers.toasts, [])
  assert.deepEqual(handlers.logs, [])
})

test('real JS exceptions with ResizeObserver wording remain visible in every handler', () => {
  const handlers = errorHandlers()
  const errors = [new TypeError('Cannot read properties of undefined'), ...notifications.map(message => new Error(message)), new Error('ResizeObserver loop failed in plugin parser')]
  for (const error of errors) {
    handlers.vue(error, null, 'fixture')
    handlers.reject({ reason: error, preventDefault: () => assert.fail('real rejection was cancelled') })
    assert.equal(handlers.window.onerror(error.message, 'fixture.js', 12, 3, error), undefined)
    assert.deepEqual(handlers.toasts.slice(-3), [
      `应用错误: ${error.message}`,
      `异步错误: ${error.message}`,
      `系统错误: ${error.message}`,
    ])
  }
  assert.equal(handlers.logs.length, errors.length * 3)
})

test('bare rejections and nearby window messages are reported without substring suppression', () => {
  const handlers = errorHandlers()
  for (const message of notifications) {
    handlers.vue(message, null, 'fixture')
    handlers.reject({ reason: message, preventDefault: () => assert.fail('bare rejection was cancelled') })
    const nearby = `${message} while parsing fixture`
    handlers.window.onerror(nearby, 'fixture.js', 1, 1, null)
    assert.deepEqual(handlers.toasts.slice(-3), [`应用错误: ${message}`, `异步错误: ${message}`, `系统错误: ${nearby}`])
  }
})

test('multiple resize deliveries measure the latest dimensions once on the next frame', () => {
  const frames = animationFrames()
  const { element, writes } = scrollbarElement()
  let measures = 0
  const measurement = createResizeObserverFrame(() => {
    measures++
    syncScrollbarWidth(element)
  }, frames)
  measurement.schedule()
  measurement.schedule()
  measurement.schedule()
  assert.equal(frames.pending.size, 1, 'frame id zero must also coalesce')
  assert.equal(measures, 0)
  assert.deepEqual(writes, [])
  element.clientWidth = 283
  frames.flush()
  assert.equal(measures, 1)
  assert.deepEqual(writes, [['--scrollbar-w', '17px']])

  measurement.schedule()
  frames.flush()
  assert.equal(measures, 2)
  assert.equal(writes.length, 1, 'unchanged measurements must not write styles')
  element.clientWidth = 300
  measurement.schedule()
  frames.flush()
  assert.deepEqual(writes.at(-1), ['--scrollbar-w', '0px'])
})

test('unmount cleanup cancels pending frames and blocks late callbacks and schedules', () => {
  const frames = animationFrames()
  let measures = 0
  const measurement = createResizeObserverFrame(() => measures++, frames)
  measurement.schedule()
  measurement.stop()
  measurement.stop()
  assert.equal(frames.pending.size, 0)
  assert.equal(frames.cancelled.length, 1)
  assert.equal(frames.cancelled[0].id, 0)
  frames.cancelled[0].callback(0)
  measurement.schedule()
  frames.flush()
  assert.equal(frames.pending.size, 0)
  assert.equal(measures, 0)
})

test('scrollbar sync handles detached nodes, overlay scrollbars and replacement parents', () => {
  assert.doesNotThrow(() => syncScrollbarWidth(null))
  assert.doesNotThrow(() => syncScrollbarWidth({ parentElement: null }))
  const first = scrollbarElement()
  syncScrollbarWidth(first.element)
  syncScrollbarWidth(first.element)
  assert.deepEqual(first.writes, [['--scrollbar-w', '15px']])
  const replacement = scrollbarElement()
  first.element.parentElement = replacement.element.parentElement
  syncScrollbarWidth(first.element)
  assert.deepEqual(replacement.writes, [['--scrollbar-w', '15px']])
  first.element.clientWidth = 310
  syncScrollbarWidth(first.element)
  assert.deepEqual(replacement.writes.at(-1), ['--scrollbar-w', '0px'])
})
