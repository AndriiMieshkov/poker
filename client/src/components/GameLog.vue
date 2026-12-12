<template>
  <section class="log card">
    <h3>Table log</h3>
    <ol ref="list">
      <li v-for="entry in entries" :key="entry.id" :class="entry.kind">{{ entry.text }}</li>
    </ol>
  </section>
</template>

<script setup>
import { nextTick, ref, watch } from 'vue';

const props = defineProps({ entries: { type: Array, default: () => [] } });
const list = ref(null);

watch(() => props.entries.at(-1)?.id, async () => {
  await nextTick();
  list.value?.scrollTo({ top: list.value.scrollHeight, behavior: 'smooth' });
});
</script>

<style scoped>
.log { padding: 12px; display: flex; flex-direction: column; min-height: 0; }
h3 { font-size: 0.85rem; text-transform: uppercase; color: var(--muted); }
ol { list-style: none; margin: 0; padding: 0; overflow-y: auto; font-size: 0.85rem; flex: 1; }
li { padding: 3px 0; border-bottom: 1px solid color-mix(in srgb, var(--border) 50%, transparent); }
li.hand { color: var(--muted); padding-top: 8px; }
li.street { color: var(--accent); }
li.win { color: var(--success); font-weight: 600; }
</style>
