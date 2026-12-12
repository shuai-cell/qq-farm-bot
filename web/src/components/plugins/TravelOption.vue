<script setup lang="ts">
import { NSwitch } from 'naive-ui/es/switch'
import { NTooltip } from 'naive-ui/es/tooltip'

defineProps<{ label: string, hint?: string, disabled?: boolean }>()
const checked = defineModel<boolean>({ required: true })
</script>

<template>
  <div class="travel-option">
    <div class="option-label">
      <button type="button" :disabled="disabled" @click="checked = !checked">
        {{ label }}
      </button>
      <NTooltip v-if="hint" :style="{ maxWidth: 'min(20rem, 80vw)' }" :keep-alive-on-hover="true">
        <template #trigger>
          <button class="option-tip" type="button" :aria-label="hint">
            <span class="i-carbon-help" />
          </button>
        </template>
        {{ hint }}
      </NTooltip>
    </div>
    <NSwitch v-model:value="checked" :disabled="disabled" :aria-label="label" />
  </div>
</template>

<style scoped>
.travel-option,
.option-label {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 5px;
}
.travel-option {
  gap: 10px;
  justify-content: space-between;
  min-height: 42px;
  border-radius: 9px;
  border: 1px solid var(--ui-border);
  padding: 6px 13px;
  background: var(--ui-surface-soft);
}
button {
  cursor: pointer;
  color: var(--ui-ink);
  background: transparent;
  border: 0;
  padding: 0;
  text-align: left;
  font: inherit;
}
button:disabled {
  cursor: default;
  color: var(--ui-muted);
}
.option-tip {
  display: grid;
  place-items: center;
  width: 22px;
  height: 26px;
  color: var(--ui-muted);
  flex: none;
}
.option-tip:hover,
.option-tip:focus-visible {
  color: var(--ui-primary);
}
.option-tip span {
  font-size: 15px;
}
</style>
