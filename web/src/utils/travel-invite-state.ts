/** ListSentInvites 好友条目状态位（实测）。 */
export const FRIEND_STATE = {
  INVITABLE: 1,
  TRAVELING: 3,
  FATIGUED: 4,
} as const

/**
 * 好友条目状态文案。
 * state=6 会长期出现在未开启同游活动的低等级好友上（空闲账号的好友列表里也会出现），
 * 不能当作“已同行”；“当前是否已有同行者”只由服务端 TravelData.companions 决定。
 */
export function travelFriendStateLabel(state: number): string {
  if (state === FRIEND_STATE.INVITABLE)
    return '可邀请'
  if (state === FRIEND_STATE.TRAVELING)
    return '旅行中'
  if (state === FRIEND_STATE.FATIGUED)
    return '疲劳中'
  return '不可邀请'
}

/** 不可邀请状态的悬停提示：不把未知状态误报成“已同行”。 */
export function travelFriendUnavailableHint(state: number): string {
  if (state === FRIEND_STATE.TRAVELING)
    return '好友当前正在旅行中'
  if (state === FRIEND_STATE.FATIGUED)
    return '好友的宠物疲劳中，休息后才能同游'
  return '好友暂不可邀请（可能未开启同游活动或等级不足）'
}
