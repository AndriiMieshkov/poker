<template>
  <img
    class="playing-card"
    :class="{ small }"
    :src="code ? `/img/${code}.png` : '/img/back.png'"
    :alt="code ? label : 'Face-down card'"
    draggable="false"
  />
</template>

<script setup>
import { computed } from 'vue';

const props = defineProps({
  /** "<rank><suit>" e.g. "14H", or null for a face-down card */
  code: { type: String, default: null },
  small: { type: Boolean, default: false },
});

const RANKS = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
const SUITS = { S: '♠', H: '♥', D: '♦', C: '♣' };

const label = computed(() => {
  const rank = Number(props.code.slice(0, -1));
  return `${RANKS[rank] ?? rank}${SUITS[props.code.slice(-1)]}`;
});
</script>

<style scoped>
.playing-card {
  width: clamp(42px, 5.5vw, 64px);
  aspect-ratio: 103 / 159;
  object-fit: contain;
  border-radius: 4px;
  box-shadow: 0 2px 6px rgb(0 0 0 / 0.45);
  animation: deal 0.25s ease-out;
  user-select: none;
}
.playing-card.small { width: clamp(30px, 3.8vw, 44px); }
@keyframes deal {
  from { transform: translateY(-12px); opacity: 0; }
}
</style>
