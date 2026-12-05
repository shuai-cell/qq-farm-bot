<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, ref } from 'vue'
import GiftCodeRedeem from '@/components/GiftCodeRedeem.vue'
import ShareLinkProbe from '@/components/ShareLinkProbe.vue'
import { useAccountStore } from '@/stores/account'

type PluginId = 'gift-code' | 'share-link'
const accountStore = useAccountStore()
const { currentAccountId } = storeToRefs(accountStore)
const selectedPlugin = ref<PluginId | null>(null)
const accountLabel = computed(() => {
  const account = accountStore.currentAccount
  return account?.name || account?.nick || (currentAccountId.value ? String(currentAccountId.value) : '未选择账号')
})
const accountRunning = computed(() => accountStore.currentAccount?.running === true)
const detailTitle = computed(() => selectedPlugin.value === 'gift-code' ? '口令兑换' : '分享链接探测')
</script>

<template>
  <section class="plugin-center">
    <header class="center-header">
      <div class="center-header__title">
        <span class="center-header__mark"><span class="i-carbon-application" aria-hidden="true" /></span>
        <div><span class="overline">农场工具箱</span><h1>插件中心</h1></div>
        <span v-if="!selectedPlugin" class="plugin-count">2 个插件</span>
      </div>
      <div class="account-chip" :class="{ 'is-running': accountRunning }" :title="accountLabel">
        <span class="account-chip__dot" aria-hidden="true" />
        <span class="account-chip__label">{{ accountLabel }}</span>
        <small v-if="currentAccountId">{{ accountRunning ? '运行中' : '未运行' }}</small>
      </div>
    </header>

    <template v-if="!selectedPlugin">
      <div class="directory-heading">
        <div><h2>为农场添一点便利</h2><p>按需打开工具，操作与结果随当前账号独立展示。</p></div><span class="directory-heading__label">全部插件</span>
      </div>
      <div class="plugin-grid">
        <article class="plugin-card plugin-card--gift">
          <div class="plugin-card__top">
            <span class="plugin-card__icon"><span class="i-carbon-gift" aria-hidden="true" /></span><span class="category-label">福利工具</span>
          </div>
          <div class="plugin-card__content">
            <div class="plugin-card__title">
              <h3>口令兑换</h3><span class="new-badge">新功能</span>
            </div><p>快速选择或输入兑换口令，等待奖励邮件，清楚区分已成功、待确认与失败。</p>
          </div>
          <div class="capability-list" aria-label="插件能力">
            <span><span class="i-carbon-flash" aria-hidden="true" />5 个快速口令</span><span><span class="i-carbon-email" aria-hidden="true" />奖励邮件确认</span>
          </div>
          <footer class="plugin-card__footer">
            <span>当前账号 · 手动兑换</span><NButton type="primary" @click="selectedPlugin = 'gift-code'">
              打开兑换<template #icon>
                <span class="i-carbon-arrow-right" />
              </template>
            </NButton>
          </footer>
        </article>
        <article class="plugin-card plugin-card--share">
          <div class="plugin-card__top">
            <span class="plugin-card__icon"><span class="i-carbon-link" aria-hidden="true" /></span><span class="category-label">以薯换福</span>
          </div>
          <div class="plugin-card__content">
            <div class="plugin-card__title">
              <h3>QQ 小程序分享链接探测</h3>
            </div><p>识别分享入口，从 Helper 会话读取当日好友铺子请求，查询行情并确认出售。</p>
          </div>
          <div class="capability-list" aria-label="插件能力">
            <span><span class="i-carbon-search" aria-hidden="true" />本地链接识别</span><span><span class="i-carbon-store" aria-hidden="true" />铺子行情与出售</span>
          </div>
          <footer class="plugin-card__footer">
            <span>凭据保护 · 成交前复核</span><NButton secondary @click="selectedPlugin = 'share-link'">
              打开探测<template #icon>
                <span class="i-carbon-arrow-right" />
              </template>
            </NButton>
          </footer>
        </article>
      </div>
      <div v-if="!currentAccountId || !accountRunning" class="directory-note" role="status">
        <span class="i-carbon-information" aria-hidden="true" /><span>{{ !currentAccountId ? '先选择一个账号，即可提交兑换或查询好友铺子。' : '当前账号未运行。你可以浏览插件，启动账号后再提交操作。' }}</span>
      </div>
    </template>

    <nav v-if="selectedPlugin" class="detail-toolbar" aria-label="插件导航">
      <NButton quaternary size="small" @click="selectedPlugin = null">
        <template #icon>
          <span class="i-carbon-arrow-left" />
        </template>插件列表
      </NButton><span class="detail-toolbar__divider" /><span>{{ detailTitle }}</span>
    </nav>
    <GiftCodeRedeem v-show="selectedPlugin === 'gift-code'" :active="selectedPlugin === 'gift-code'" />
    <ShareLinkProbe v-show="selectedPlugin === 'share-link'" :active="selectedPlugin === 'share-link'" />
  </section>
</template>

<style scoped>
.plugin-center {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 21px;
  padding-bottom: 16px;
  color: var(--ui-ink);
}
.center-header {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 17px;
  border-bottom: 1px solid var(--ui-border);
}
.center-header__title {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 11px;
}
.center-header__mark {
  display: grid;
  flex: none;
  width: 39px;
  height: 39px;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--ui-primary) 14%, transparent);
  border-radius: 12px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 20px;
}
.center-header__title h1 {
  margin: 1px 0 0;
  color: var(--ui-ink);
  font-size: 21px;
  font-weight: 750;
  line-height: 1.25;
  letter-spacing: -0.03em;
}
.overline {
  color: var(--ui-subtle);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.1em;
}
.plugin-count {
  align-self: flex-end;
  margin: 0 0 3px 2px;
  color: var(--ui-subtle);
  font-size: 11px;
  white-space: nowrap;
}
.account-chip {
  display: flex;
  max-width: min(42%, 300px);
  align-items: center;
  gap: 7px;
  padding: 7px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 9px;
  background: var(--ui-surface);
  font-size: 11px;
}
.account-chip__dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ui-subtle);
}
.account-chip.is-running .account-chip__dot {
  background: var(--ui-primary);
  box-shadow: 0 0 0 3px var(--ui-primary-soft);
}
.account-chip__label {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.account-chip > small {
  flex: none;
  color: var(--ui-subtle);
  font-size: 10px;
}
.directory-heading {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 15px;
  padding: 2px 0 0;
}
.directory-heading h2 {
  margin: 0;
  color: var(--ui-ink);
  font-size: 16px;
  font-weight: 700;
}
.directory-heading p {
  margin: 5px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.6;
}
.directory-heading__label {
  flex: none;
  padding-bottom: 2px;
  color: var(--ui-subtle);
  font-size: 10px;
}
.plugin-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px;
}
.plugin-card {
  display: flex;
  position: relative;
  min-width: 0;
  flex-direction: column;
  overflow: hidden;
  padding: 24px;
  border: 1px solid var(--ui-border);
  border-radius: 20px;
  background: var(--ui-surface);
  box-shadow: var(--ui-shadow-sm);
}
.plugin-card--gift {
  --card-accent: var(--ui-primary);
  --card-soft: var(--ui-primary-soft);
}
.plugin-card--share {
  --card-accent: var(--ui-blue);
  --card-soft: var(--ui-blue-soft);
}
.plugin-card::before {
  position: absolute;
  top: 0;
  right: 24px;
  left: 24px;
  height: 2px;
  background: color-mix(in srgb, var(--card-accent) 48%, transparent);
  content: '';
}
.plugin-card__top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.plugin-card__icon {
  display: grid;
  flex: none;
  width: 52px;
  height: 52px;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--card-accent) 12%, transparent);
  border-radius: 16px;
  background: var(--card-soft);
  color: var(--card-accent);
  font-size: 27px;
}
.category-label {
  margin-top: 2px;
  padding: 4px 8px;
  border-radius: 6px;
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
  font-size: 10px;
}
.plugin-card__content {
  min-width: 0;
  margin-top: 19px;
}
.plugin-card__title {
  display: flex;
  min-width: 0;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.plugin-card__title h3 {
  margin: 0;
  color: var(--ui-ink);
  font-size: 17px;
  font-weight: 750;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.new-badge {
  padding: 2px 6px;
  border-radius: 5px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 9px;
  font-weight: 650;
}
.plugin-card__content p {
  margin: 9px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.8;
  overflow-wrap: anywhere;
}
.capability-list {
  display: flex;
  flex: 1;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 9px 17px;
  margin-top: 17px;
  padding-bottom: 23px;
}
.capability-list > span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--ui-muted);
  font-size: 11px;
}
.capability-list > span > span {
  color: var(--card-accent);
  font-size: 14px;
}
.plugin-card__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding-top: 16px;
  border-top: 1px solid var(--ui-border);
}
.plugin-card__footer > span {
  color: var(--ui-subtle);
  font-size: 10px;
}
.plugin-card__footer :deep(.n-button) {
  flex: none;
}
.directory-note {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 0 2px;
  color: var(--ui-subtle);
  font-size: 11px;
  line-height: 1.65;
}
.directory-note > span:first-child {
  flex: none;
  margin-top: 2px;
  font-size: 14px;
}
.detail-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: -5px;
  color: var(--ui-muted);
  font-size: 12px;
}
.detail-toolbar__divider {
  width: 1px;
  height: 13px;
  background: var(--ui-border-strong);
}
@media (max-width: 760px) {
  .plugin-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 15px;
  }
  .plugin-card {
    padding: 21px;
  }
  .capability-list {
    flex: none;
    padding-bottom: 18px;
  }
}
@media (max-width: 600px) {
  .plugin-center {
    gap: 17px;
  }
  .center-header {
    gap: 10px;
    padding-bottom: 14px;
  }
  .center-header__title {
    gap: 8px;
  }
  .center-header__mark {
    width: 33px;
    height: 33px;
    border-radius: 10px;
    font-size: 18px;
  }
  .center-header__title h1 {
    font-size: 18px;
  }
  .plugin-count,
  .directory-heading__label,
  .account-chip > small {
    display: none;
  }
  .account-chip {
    max-width: 42%;
    padding: 6px 8px;
    font-size: 10px;
  }
  .directory-heading h2 {
    font-size: 15px;
  }
  .directory-heading p {
    font-size: 11px;
  }
  .plugin-card {
    padding: 20px;
    border-radius: 17px;
  }
  .plugin-card__icon {
    width: 46px;
    height: 46px;
    border-radius: 14px;
    font-size: 24px;
  }
  .plugin-card__content {
    margin-top: 15px;
  }
  .plugin-card__title h3 {
    font-size: 16px;
  }
}
</style>
