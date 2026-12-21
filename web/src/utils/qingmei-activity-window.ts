import { brewMinFruit, isQingMeiActive, normalizeQingMeiSwitches, QINGMEI_SWITCHES } from '../../../core/src/config/qingmei-activity-window'

export { brewMinFruit, QINGMEI_MAX_MIN_FRUIT, QINGMEI_BEGIN_SEC, QINGMEI_DAILY_END_SEC, QINGMEI_END_SEC, QINGMEI_SWITCHES } from '../../../core/src/config/qingmei-activity-window'
export { isQingMeiActive as qingMeiActive }

type Switches = Record<typeof QINGMEI_SWITCHES[number], boolean>
type Config = Switches & { qingmei_auto_brew_min_fruit: number }

export function qingMeiConfig(input: Partial<Config>, now: number): Config {
  const config = Object.fromEntries(QINGMEI_SWITCHES.map(key => [key, input[key] === true])) as Switches
  normalizeQingMeiSwitches(config, now)
  return { ...config, qingmei_auto_brew_min_fruit: brewMinFruit(input.qingmei_auto_brew_min_fruit) }
}
