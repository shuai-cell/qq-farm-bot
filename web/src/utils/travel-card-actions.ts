import type { TravelActivityDto, TravelCardDto, TravelCardHolderDto } from '@/stores/travel'

/** 保持组件入口与 store 写入校验一致；未知额度、未知名单和旧快照一律只读。 */
export function travelCardAskBlockReason(
  activity: TravelActivityDto | null,
  card: TravelCardDto | null,
  holder: TravelCardHolderDto | undefined,
  state: { disabled?: boolean, holdersKnown?: boolean, holdersLoading?: boolean, holderError?: string, pending?: boolean } = {},
): string {
  if (state.disabled || !activity)
    return '请先刷新旅行状态'
  if (!activity.active)
    return '当前旅行纪念未开放'
  if (activity.cardBookAvailable !== true)
    return '卡册暂未读取成功'
  if (activity.cardCapabilities?.askCard !== true)
    return '索卡接口尚未开放'
  if (!card || card.owned)
    return card?.owned ? '这张明信片已收录' : '未找到当前明信片'
  const left = activity.cardQuota?.askLeft
  if (!Number.isInteger(left) || Number(left) < 0)
    return '今日索卡额度尚未确认'
  if (left === 0)
    return '今日索卡次数已用完'
  if (state.holderError)
    return '好友持卡读取失败，请重试'
  if (state.holdersLoading || !state.holdersKnown)
    return '正在确认好友持卡'
  if (state.pending)
    return '索卡请求处理中'
  if (!holder || !holder.uid || !(holder.count > 0))
    return '请选择持有此卡的好友'
  return ''
}
