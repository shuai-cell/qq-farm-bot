<script setup lang="ts">
import type { ActivityTab } from '@/components/activity/BottomNav.vue'
import type { ActivityDirectoryItemDto, ActivityGameplayKey } from '@/stores/activity-center'
import { useNotification } from 'naive-ui/es/notification'
import { storeToRefs } from 'pinia'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { resolveActivityGameplay } from '@/components/activity/gameplays'
import ShareRewardActivity from '@/components/activity/ShareRewardActivity.vue'
import { useAccountStore } from '@/stores/account'
import { useActivityCenterStore } from '@/stores/activity-center'
import { useAppStore } from '@/stores/app'
import { useFriendStore } from '@/stores/friend'
import ActivityDirectoryPage from './activity-center/ActivityDirectoryPage.vue'
import AutumnActivityPage from './activity-center/AutumnActivityPage.vue'
import CharityActivityPage from './activity-center/CharityActivityPage.vue'
import MilkTeaPage from './activity-center/MilkTeaPage.vue'
import MugePage from './activity-center/MugePage.vue'
import ChuanShuActivityPanel from '@/components/activity/ChuanShuActivityPanel.vue'
import PetDiaryPage from './activity-center/PetDiaryPage.vue'
import QingMeiActivityPage from './activity-center/QingMeiActivityPage.vue'
import QixiActivityPage from './activity-center/QixiActivityPage.vue'
import StellarActivityPage from './activity-center/StellarActivityPage.vue'
import SweetPotatoPage from './activity-center/SweetPotatoPage.vue'
import WeatherActivityPage from './activity-center/WeatherActivityPage.vue'

const props = withDefaults(defineProps<{ space?: 'farm' | 'ranch' }>(), { space: 'farm' })
const router = useRouter()
const route = useRoute()
const notification = useNotification()
const accountStore = useAccountStore()
const activityStore = useActivityCenterStore()
const friendStore = useFriendStore()
const { currentAccountId } = storeToRefs(accountStore)
const { season, shop, solarTerms, constellation, notice, actionError } = storeToRefs(activityStore)
const selectedActivity = ref<ActivityGameplayKey | null>(null)
const selectedInstanceId = ref('')
const appStore = useAppStore()
watch(selectedActivity, (value) => {
  appStore.activityDetailOpen = !!value
}, { immediate: true })
const stellarEntryTab = ref<ActivityTab>('travel')
const stellarDetailsAvailable = computed(() => !!(season.value || shop.value || constellation.value || solarTerms.value))

function accountId() {
  return String(currentAccountId.value || '')
}

async function openActivity(activity: ActivityDirectoryItemDto) {
  const gameplay = resolveActivityGameplay(activity)
  if (!gameplay)
    return
  if (gameplay.module.key === 'stellar')
    stellarEntryTab.value = gameplay.entryTab as ActivityTab

  selectedActivity.value = gameplay.module.key
  selectedInstanceId.value = activity.instanceId || activity.activityIds.find(id => ['2026092501', '2026110104'].includes(id)) || ''
  if (['pet', 'wish', 'happy', 'milk', 'muge', 'chuanshu'].includes(gameplay.module.key))
    return
  const detailsLoaded = await activityStore.loadDetails(accountId(), gameplay.module.key)
  if (gameplay.module.key === 'qixi' && currentAccountId.value) {
    await friendStore.fetchFriends(String(currentAccountId.value))
  }
  else if (gameplay.module.key === 'weather' && currentAccountId.value && detailsLoaded) {
    void activityStore.loadWeatherFriends(String(currentAccountId.value))
  }
}

function openPetTravel() {
  selectedActivity.value = null
  router.push({ name: 'personal', query: { tab: 'travel' } })
}

function goBack() {
  if (selectedActivity.value) {
    selectedActivity.value = null
    return
  }
  router.back()
}

watch(currentAccountId, () => {
  selectedActivity.value = null
  if (props.space === 'farm')
    activityStore.refresh(accountId())
}, { flush: 'post' })

watch([notice, actionError], ([successMessage, failureMessage]) => {
  if (!selectedActivity.value)
    return

  if (failureMessage) {
    notification.error({
      title: '操作失败',
      content: failureMessage,
      duration: 5000,
      keepAliveOnHover: true,
    })
  }
  else if (successMessage) {
    notification.success({
      title: '操作成功',
      content: successMessage,
      duration: 3500,
      keepAliveOnHover: true,
    })
  }
  else {
    return
  }

  activityStore.clearActionMessages()
})

watch(stellarDetailsAvailable, (available) => {
  if (selectedActivity.value === 'stellar' && !available)
    selectedActivity.value = null
})

onMounted(() => {
  if (props.space === 'farm')
    activityStore.refresh(accountId())
  if (props.space === 'farm' && route.query.detail === 'chuanshu') {
    const activity: ActivityDirectoryItemDto = {
      id: '2026122501', activityIds: ['2026122500', '2026122501'], name: '川蜀纪行',
      startTime: 1796954400000, endTime: 1799510399000, gameplayKey: 'chuanshu',
      gameplayTargets: ['chuanshu'], detailTarget: 'chuanshu',
    }
    void openActivity(activity)
    router.replace({ name: 'activity-center' })
  }
})
onUnmounted(() => {
  appStore.activityDetailOpen = false
})
</script>

<template>
  <ActivityDirectoryPage
    v-if="!selectedActivity"
    :space="space"
    @back="goBack"
    @open="openActivity"
  />
  <MugePage v-else-if="selectedActivity === 'muge'" @back="goBack" />
  <ChuanShuActivityPanel v-else-if="selectedActivity === 'chuanshu'" @back="goBack" @open-travel="openPetTravel" />
  <SweetPotatoPage v-else-if="selectedActivity === 'sweet-potato'" @back="goBack" />
  <MilkTeaPage v-else-if="selectedActivity === 'milk'" @back="goBack" />
  <ShareRewardActivity v-else-if="selectedActivity === 'happy'" :activity-id="selectedInstanceId" @back="goBack" />
  <AutumnActivityPage
    v-else-if="selectedActivity === 'wish'"
    kind="wish"
    @back="goBack"
  />
  <StellarActivityPage
    v-else-if="selectedActivity === 'stellar'"
    :entry-tab="stellarEntryTab"
    @back="goBack"
  />
  <QixiActivityPage
    v-else-if="selectedActivity === 'qixi'"
    @back="goBack"
  />
  <QingMeiActivityPage
    v-else-if="selectedActivity === 'qingmei'"
    @back="goBack"
  />
  <CharityActivityPage
    v-else-if="selectedActivity === 'charity'"
    @back="goBack"
  />
  <WeatherActivityPage
    v-else-if="selectedActivity === 'weather'"
    @back="goBack"
  />
  <PetDiaryPage v-else-if="selectedActivity === 'pet'" @back="goBack" />
</template>

<style>
.activity-center {
  position: relative;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.activity-content {
  position: absolute;
  inset: calc(110px + env(safe-area-inset-top)) 24px 24px 260px;
  overflow-x: hidden;
  overflow-y: auto;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: color-mix(in srgb, var(--ui-surface) 64%, transparent);
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: rgba(67, 141, 99, 0.35) transparent;
}

.activity-message {
  position: absolute;
  z-index: 25;
  top: calc(102px + env(safe-area-inset-top));
  right: 36px;
  left: 272px;
  min-height: 30px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 10px;
  border: 1px solid color-mix(in srgb, var(--ui-danger) 28%, transparent);
  border-radius: 10px;
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-size: 10px;
}

.activity-message.success {
  border-color: color-mix(in srgb, var(--ui-primary) 28%, transparent);
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.activity-message button {
  flex: none;
  padding: 3px 8px;
  border: 1px solid currentcolor;
  border-radius: 8px;
  color: inherit;
  background: transparent;
  cursor: pointer;
}

.activity-state {
  position: absolute;
  z-index: 5;
  inset: calc(110px + env(safe-area-inset-top)) 24px 24px 260px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--ui-ink);
  text-align: center;
}

.activity-state strong {
  margin-top: 12px;
  font-size: 16px;
}

.activity-state span {
  margin-top: 4px;
  color: var(--ui-muted);
  font-size: 11px;
}

.activity-spinner {
  width: 43px;
  height: 43px;
  border: 3px solid rgba(67, 141, 99, 0.18);
  border-top-color: var(--ui-primary);
  border-radius: 50%;
  animation: spin 0.85s linear infinite;
}

.gameplay-content {
  inset: calc(86px + env(safe-area-inset-top)) 0 0;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  border: 0;
  border-radius: 0;
  background: transparent;
  touch-action: pan-y;
  -webkit-overflow-scrolling: touch;
}

.detail-state {
  inset: calc(86px + env(safe-area-inset-top)) 0 0;
  border-radius: 0;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 900px) {
  .activity-content,
  .activity-state {
    inset: calc(136px + env(safe-area-inset-top)) 10px 10px;
    border-radius: var(--ui-radius-card);
  }

  .activity-content--travel {
    overflow: hidden;
  }

  .activity-message {
    top: calc(128px + env(safe-area-inset-top));
    right: 18px;
    left: 18px;
  }

  .gameplay-content,
  .detail-state {
    inset: calc(72px + env(safe-area-inset-top)) 0 0;
    border-radius: 0;
  }
}
</style>
