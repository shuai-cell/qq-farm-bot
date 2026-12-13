<script setup lang="ts">
import type { TravelPassDto, TravelPassTierDto } from '@/stores/travel'
import { computed, ref } from 'vue'

const props = defineProps<{
  pass: TravelPassDto | null
  pending?: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ claim: [] }>()

const tiers = computed<TravelPassTierDto[]>(() => props.pass?.tiers ?? [])
const progress = computed(() => props.pass?.progress ?? 0)
const claimable = computed(() => new Set(props.pass?.claimable ?? []))
const unlocked = computed(() => !!props.pass?.unlocked)
const failedRewards = ref(new Set<string>())
const nextTier = computed(() => tiers.value.find(tier => target(tier) > progress.value))
const nextTarget = computed(() => nextTier.value ? target(nextTier.value) : 0)
const lanes = [
  { key: 'freeRewards', label: '免费', style: 'lane--free' },
  { key: 'rewards', label: '进阶', style: 'lane--paid' },
] as const

function target(tier: TravelPassTierDto) {
  const condition = tier.conditions.find(row => row.target > 0)
  return condition ? condition.target : 0
}

function stateLabel(tier: TravelPassTierDto, lane: 'freeRewards' | 'rewards') {
  if (!tier[lane]?.length)
    return '—'
  if (lane === 'rewards' && !unlocked.value)
    return '未解锁'
  if (lane === 'freeRewards' && tier.freeClaimed)
    return '已领取'
  if (tier.state === 3)
    return '已领取'
  if (claimable.value.has(tier.id))
    return '可领取'
  return tier.state === 1 ? '未达成' : '暂无可领'
}

function number(value: string | number) {
  const parsed = Number(value || 0)
  return parsed >= 10000 ? `${(parsed / 10000).toFixed(parsed % 10000 === 0 ? 0 : 1)} 万` : String(parsed)
}

</script>

<template>
  <div class="pass">
    <header class="pass__bar">
      <div class="pass__score">
        <b>{{ progress.toLocaleString('zh-CN') }}</b>
        <span>纪行积分</span>
        <template v-if="nextTier">
          <span>距第 {{ nextTier.id }} 档还差 {{ (nextTarget - progress).toLocaleString('zh-CN') }}</span>
          <progress :value="progress" :max="nextTarget" :aria-label="`第 ${nextTier.id} 档积分进度`" />
        </template>
      </div>
      <div class="pass__actions">
        <span v-if="!unlocked" class="pass__hint">
          进阶奖励需解锁后领取
        </span>
        <button
          type="button"
          class="pass__claim"
          :disabled="pending || disabled || !claimable.size"
          @click="emit('claim')"
        >
          {{ pending ? '领取中…' : claimable.size ? `一键领取 ${claimable.size} 档` : '暂无可领取' }}
        </button>
      </div>
    </header>

    <p v-if="!tiers.length" class="pass__hint">暂未返回战令档位</p>
    <div v-else class="pass__grid">
      <article
        v-for="tier in tiers"
        :key="tier.id"
        class="tier"
        :class="{
          'tier--claimed': tier.state === 3,
          'tier--ready': claimable.has(tier.id),
        }"
      >
        <header class="tier__head">
          <b>{{ tier.id }} 档</b>
          <span v-if="target(tier)">{{ target(tier).toLocaleString('zh-CN') }} 积分</span>
          <span v-else-if="tier.conditions.some(row => row.reached)">已达成</span>
        </header>

        <div v-for="lane in lanes" :key="lane.key" class="lane" :class="[lane.style, { 'lane--locked': lane.key === 'rewards' && !unlocked }]">
          <span class="lane__tag">{{ lane.label }}</span>
          <div class="lane__items">
            <span v-for="(item, index) in tier[lane.key]" :key="`${item.id}-${index}`" class="lane__item" :title="item.name || `物品 #${item.id}`">
              <i class="lane__icon">
                <img v-if="item.image && !failedRewards.has(item.image)" :src="item.image" alt="" @error="failedRewards.add(item.image)">
                <span v-else>{{ item.name.slice(0, 1) || '礼' }}</span>
              </i>
              <span class="lane__name">{{ item.name || `#${item.id}` }}</span>
              <small>×{{ number(item.count) }}</small>
            </span>
            <span v-if="!tier[lane.key]?.length" class="lane__empty">—</span>
          </div>
          <span class="lane__state">{{ stateLabel(tier, lane.key) }}</span>
        </div>
      </article>
    </div>

    <footer v-if="tiers.length" class="pass__foot">
      <span>共 {{ tiers.length }} 档 · 已领取 {{ tiers.filter(tier => tier.state === 3).length }} 档</span>
      <span v-if="pass?.costs.length">
        进阶解锁：{{ pass.costs.map(item => `${item.name} ×${item.count}`).join(' · ') }}
      </span>
    </footer>
  </div>
</template>

<style scoped>
.pass {
  --chuanshu-accent: #c96a35;
  --chuanshu-accent-soft: color-mix(in srgb, var(--chuanshu-accent) 11%, var(--ui-surface-solid));
  --chuanshu-paid: #6c7cae;
  --chuanshu-paid-soft: color-mix(in srgb, var(--chuanshu-paid) 11%, var(--ui-surface-solid));
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.pass__bar {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-strong);
  backdrop-filter: blur(6px);
}
.pass__score {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 5px;
}
.pass__score progress {
  flex: 1 0 100%;
  height: 6px;
  accent-color: var(--chuanshu-accent);
}
.pass__score b {
  font-size: 22px;
  font-weight: 700;
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}
.pass__score span {
  font-size: 12px;
  color: var(--ui-muted);
}
.pass__actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 10px;
}
.pass__hint {
  font-size: 11.5px;
  color: var(--ui-subtle);
}
.pass__claim {
  padding: 7px 16px;
  border: 1px solid transparent;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 600;
  color: #fff;
  background: var(--chuanshu-accent);
  cursor: pointer;
  transition: filter 0.16s ease, transform 0.16s ease;
}
.pass__claim:hover:not(:disabled) {
  filter: brightness(1.06);
  transform: translateY(-1px);
}
.pass__claim:disabled {
  color: var(--ui-subtle);
  background: var(--ui-surface-soft);
  border-color: var(--ui-border);
  cursor: not-allowed;
}
.pass__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(238px, 1fr));
  gap: 10px;
}
.tier {
  padding: 9px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
  transition: transform 0.16s ease, box-shadow 0.16s ease, border-color 0.16s ease;
}
.tier:hover {
  transform: translateY(-2px);
  box-shadow: var(--ui-shadow-md);
}
.tier--ready {
  border-color: color-mix(in srgb, var(--chuanshu-accent) 46%, var(--ui-border));
}
.tier--claimed {
  background: color-mix(in srgb, var(--ui-surface-soft) 58%, var(--ui-surface-solid));
}
.tier__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding: 1px 3px 7px;
}
.tier__head b {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--ui-ink);
}
.tier__head span {
  font-size: 11px;
  color: var(--ui-subtle);
}
.lane {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 7px;
  border-radius: 9px;
}
.lane + .lane {
  margin-top: 5px;
}
.lane--free {
  background: var(--chuanshu-accent-soft);
}
.lane--paid {
  background: var(--chuanshu-paid-soft);
}
.lane--locked {
  opacity: 0.68;
}
.lane__tag {
  flex: none;
  padding: 1px 5px;
  border-radius: 5px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.3px;
  color: #fff;
  background: var(--chuanshu-accent);
}
.lane--paid .lane__tag {
  background: var(--chuanshu-paid);
}
.lane__items {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  flex: 1;
  min-width: 0;
}
.lane__item {
  display: inline-flex;
  max-width: 100%;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.lane__icon {
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  flex: none;
  border-radius: 5px;
  font-style: normal;
  font-size: 9.5px;
  font-weight: 700;
  color: var(--ui-ink);
  background: color-mix(in srgb, var(--ui-surface-solid) 82%, transparent);
  overflow: hidden;
}
.lane__icon img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.lane__name {
  font-size: 11.5px;
  color: var(--ui-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 76px;
}
.lane__item small {
  flex: none;
  font-size: 10.5px;
  color: var(--ui-muted);
}
.lane__empty {
  font-size: 11px;
  color: var(--ui-subtle);
}
.lane__state {
  flex: none;
  font-size: 10.5px;
  color: var(--ui-muted);
}
.tier--claimed .lane__state {
  color: var(--ui-subtle);
}
.tier--ready .lane__state {
  color: var(--chuanshu-accent);
  font-weight: 600;
}
.pass__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 2px 4px 6px;
  font-size: 11.5px;
  color: var(--ui-subtle);
}
@media (max-width: 720px) {
  .pass__bar {
    flex-wrap: wrap;
  }
  .pass__actions {
    width: 100%;
    flex-wrap: wrap;
    justify-content: space-between;
  }
  .pass__grid {
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  }
  .pass__foot {
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
  }
}
</style>
