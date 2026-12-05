const resizeObserverMessages = new Set([
  'ResizeObserver loop completed with undelivered notifications.',
  'ResizeObserver loop limit exceeded',
])

/** Browser delivery notifications are ErrorEvents without an underlying JS exception. */
export function isResizeObserverLoopNotification(value: unknown): boolean {
  if (!value || typeof value !== 'object')
    return false

  const event = value as { type?: unknown, message?: unknown, error?: unknown }
  return event.type === 'error'
    && 'error' in event
    && event.error == null
    && typeof event.message === 'string'
    && resizeObserverMessages.has(event.message)
}

/** Coalesce observer reads/writes outside the current resize delivery cycle. */
export function createResizeObserverFrame(
  measure: () => void,
  frames: Pick<Window, 'requestAnimationFrame' | 'cancelAnimationFrame'> = window,
) {
  let frame: number | undefined
  let stopped = false

  function schedule() {
    if (stopped || frame !== undefined)
      return
    frame = frames.requestAnimationFrame(() => {
      frame = undefined
      if (!stopped)
        measure()
    })
  }

  function stop() {
    stopped = true
    if (frame !== undefined) {
      frames.cancelAnimationFrame(frame)
      frame = undefined
    }
  }

  return { schedule, stop }
}

export function syncScrollbarWidth(element: HTMLElement | null) {
  const style = element?.parentElement?.style
  if (!element || !style)
    return

  // Classic scrollbars occupy layout space; overlay scrollbars occupy none.
  const width = `${Math.max(0, element.offsetWidth - element.clientWidth)}px`
  if (style.getPropertyValue('--scrollbar-w') !== width)
    style.setProperty('--scrollbar-w', width)
}
