<script setup lang="ts">
import type { ActivityRulesDto } from '@/stores/activity-center'
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'

withDefaults(defineProps<{
  open: boolean
  rules?: ActivityRulesDto | null
  title?: string
  closeLabel?: string
}>(), {
  rules: null,
  title: '',
  closeLabel: '关闭活动说明',
})

const emit = defineEmits<{ close: [] }>()

function handleShowChange(show: boolean) {
  if (!show)
    emit('close')
}
</script>

<template>
  <NModal
    :show="open"
    :mask-closable="true"
    :close-on-esc="true"
    :auto-focus="false"
    @update:show="handleShowChange"
  >
    <NCard
      class="activity-rules-dialog"
      role="dialog"
      aria-modal="true"
      :bordered="false"
      :title="title || rules?.title || '活动说明'"
      :closable="true"
      :aria-label="closeLabel"
      @close="emit('close')"
    >
      <div class="activity-rules-paper dialog-scroll">
        <slot name="guide" />
        <slot>
          <div v-if="rules?.paragraphs.length" class="activity-rules-copy">
            <p v-for="(paragraph, index) in rules.paragraphs" :key="index">
              {{ paragraph }}
            </p>
          </div>
          <p v-else class="activity-rules-empty">
            暂无活动说明
          </p>
        </slot>
      </div>
    </NCard>
  </NModal>
</template>

<style scoped>
.activity-rules-dialog {
  width: min(540px, calc(100vw - 32px));
  border-radius: 16px;
}

.activity-rules-dialog :deep(.n-card-header) {
  padding: 16px 20px 12px;
  border-bottom: 1px solid var(--ui-border);
}

.activity-rules-dialog :deep(.n-card-header__main) {
  color: var(--ui-ink);
  font-size: 16px;
  font-weight: var(--fw-700);
  letter-spacing: 0.01em;
}

.activity-rules-dialog :deep(.n-card__content) {
  padding: 16px 20px 20px;
}

.activity-rules-paper {
  max-height: min(70vh, 580px);
  overflow-y: auto;
}

.activity-rules-copy {
  color: var(--ui-ink, var(--n-text-color));
  font-size: 13.5px;
  line-height: 1.75;
}

.activity-rules-copy p {
  margin: 0 0 10px;
  white-space: pre-line;
}

.activity-rules-copy p:first-child {
  font-weight: var(--fw-600);
}

.activity-rules-empty {
  margin: 0;
  padding: 32px 0;
  color: var(--ui-muted, var(--n-text-color-3));
  text-align: center;
}
</style>
