<template>
  <div class="action-bar">
    <template v-if="legal">
      <button class="btn btn-danger" @click="emit('act', 'fold')">Fold</button>
      <button v-if="legal.check" class="btn" @click="emit('act', 'check')">Check</button>
      <button v-else class="btn" @click="emit('act', 'call')">
        Call {{ legal.call.toLocaleString() }}
      </button>

      <div v-if="legal.raise" class="raise">
        <div class="presets">
          <button v-for="p in presets" :key="p.label" class="btn btn-ghost small" @click="raiseTo = p.value">{{ p.label }}</button>
        </div>
        <input
          v-model.number="raiseTo"
          type="range"
          :min="legal.raise.min"
          :max="legal.raise.max"
          step="1"
          aria-label="Raise amount"
        />
        <button class="btn btn-primary" @click="submitRaise">
          {{ isAllIn ? 'All-in' : `${currentBet ? 'Raise to' : 'Bet'} ${raiseTo.toLocaleString()}` }}
        </button>
      </div>
    </template>
    <p v-else class="muted waiting">{{ waitingText }}</p>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';

const props = defineProps({
  legal: { type: Object, default: null },
  pot: { type: Number, default: 0 },
  currentBet: { type: Number, default: 0 },
  waitingText: { type: String, default: '' },
});
const emit = defineEmits(['act']);

const raiseTo = ref(0);
watch(() => props.legal?.raise, (raise) => {
  if (raise) raiseTo.value = raise.min;
}, { immediate: true });

const clamp = (v) => Math.round(Math.min(props.legal.raise.max, Math.max(props.legal.raise.min, v)));
const presets = computed(() => {
  if (!props.legal?.raise) return [];
  const afterCall = props.pot + (props.legal.call ?? 0);
  return [
    { label: 'Min', value: props.legal.raise.min },
    { label: '½ pot', value: clamp(props.currentBet + afterCall / 2) },
    { label: 'Pot', value: clamp(props.currentBet + afterCall) },
    { label: 'Max', value: props.legal.raise.max },
  ];
});
const isAllIn = computed(() => raiseTo.value >= props.legal?.raise?.max);

function submitRaise() {
  if (isAllIn.value) emit('act', 'allIn');
  else emit('act', 'raise', raiseTo.value);
}
</script>

<style scoped>
.action-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 12px;
  min-height: 64px;
  background: var(--surface);
  border-top: 1px solid var(--border);
}
.raise { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.presets { display: flex; gap: 4px; }
.small { padding: 6px 8px; font-size: 0.8rem; }
input[type='range'] { width: 180px; accent-color: var(--accent); }
.waiting { margin: 0; }
</style>
