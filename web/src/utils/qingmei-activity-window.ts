import { isQingMeiActive, normalizeQingMeiSwitches, QINGMEI_SWITCHES } from '../../../core/src/config/qingmei-activity-window'

export { QINGMEI_BEGIN_SEC, QINGMEI_DAILY_END_SEC, QINGMEI_END_SEC, QINGMEI_SWITCHES } from '../../../core/src/config/qingmei-activity-window'
export { isQingMeiActive as qingMeiActive }

type Config = Record<typeof QINGMEI_SWITCHES[number], boolean>

export function qingMeiConfig(input: Partial<Config>, now: number): Config {
  const config = Object.fromEntries(QINGMEI_SWITCHES.map(key => [key, input[key] === true])) as Config
  normalizeQingMeiSwitches(config, now)
  return config
}
