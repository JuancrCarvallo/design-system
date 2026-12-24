<template>
  <div class="alert" :class="`alert--${severity}`" role="alert">
    <strong v-if="title" class="alert__title">{{ title }}</strong>
    <slot />
  </div>
</template>

<script setup lang="ts">
withDefaults(
  defineProps<{
    severity?: 'info' | 'success' | 'warning' | 'error';
    title?: string;
    dismissible?: boolean;
  }>(),
  { severity: 'info', dismissible: false },
);
</script>

<style scoped lang="scss">
.alert {
  padding: 12px 16px;
  border-radius: var(--radius-sm);
  color: var(--color-text);

  &--success {
    border-left: 4px solid var(--color-success);
  }

  &--warning {
    border-left: 4px solid var(--color-warning);
  }

  &--error {
    border-left: 4px solid var(--color-danger);
  }

  &--info {
    border-left: 4px solid #7c3aed; /* deliberate deviation: not in the palette */
  }
}
</style>
