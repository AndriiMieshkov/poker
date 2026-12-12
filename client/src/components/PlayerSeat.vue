<template>
  <div
    class="seat"
    :class="{ me: isMe, acting: isActor, folded: player.folded, out: !player.inHand, winner: winAmount > 0 }"
  >
    <div class="cards">
      <PlayingCard v-for="(card, i) in player.cards" :key="i" :code="card" :small="!isMe" />
    </div>
    <div class="plate">
      <img v-if="isDealer" class="dealer" src="/img/DEALER-CHIP.png" alt="Dealer" title="Dealer button" />
      <div class="name">
        <span class="dot" :class="{ offline: !player.connected }" :title="player.connected ? 'Online' : 'Offline'" />
        {{ isMe ? `${player.name} (you)` : player.name }}
      </div>
      <div class="stack">{{ player.stack.toLocaleString() }}</div>
      <div v-if="badge" class="badge">{{ badge }}</div>
      <div v-if="isActor && deadline" class="timer"><div class="timer-fill" :style="timerStyle" /></div>
    </div>
    <div v-if="showdownHand" class="hand-name">{{ showdownHand }}</div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import PlayingCard from './PlayingCard.vue';

const props = defineProps({
  player: { type: Object, required: true },
  isMe: Boolean,
  isDealer: Boolean,
  isActor: Boolean,
  deadline: { type: Number, default: null },
  winAmount: { type: Number, default: 0 },
  showdownHand: { type: String, default: null },
});

const ACTION_LABELS = {
  fold: 'Fold', check: 'Check', call: 'Call', raise: 'Raise', allIn: 'All-in', smallBlind: 'SB', bigBlind: 'BB',
};

const badge = computed(() => {
  if (props.winAmount) return `Wins ${props.winAmount.toLocaleString()}`;
  if (!props.player.inHand) return props.player.stack === 0 ? 'Busted' : 'Next hand';
  if (props.player.allIn) return 'All-in';
  const a = props.player.lastAction;
  return a ? ACTION_LABELS[a.type] : null;
});

// Countdown bar for the acting player; the deadline comes from the server.
const now = ref(Date.now());
let total = 1;
let raf;
const tick = () => {
  now.value = Date.now();
  raf = requestAnimationFrame(tick);
};
watch(() => props.isActor && props.deadline, (active) => {
  cancelAnimationFrame(raf);
  if (!active) return;
  total = Math.max(1, props.deadline - Date.now());
  tick();
}, { immediate: true });
onBeforeUnmount(() => cancelAnimationFrame(raf));

const timerStyle = computed(() => {
  const left = Math.max(0, props.deadline - now.value);
  return { width: `${Math.min(100, (left / total) * 100)}%`, background: left < 5000 ? 'var(--danger)' : 'var(--accent)' };
});
</script>

<style scoped>
.seat { display: flex; flex-direction: column; align-items: center; gap: 4px; width: 140px; transition: opacity 0.2s; }
.seat.folded .cards, .seat.out { opacity: 0.45; }
.cards { display: flex; gap: 3px; min-height: 20px; }
.plate {
  position: relative;
  min-width: 120px;
  padding: 6px 12px 8px;
  border-radius: 10px;
  background: rgb(15 20 18 / 0.92);
  border: 2px solid var(--border);
  text-align: center;
}
.seat.acting .plate { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 35%, transparent); }
.seat.winner .plate { border-color: var(--success); }
.seat.me .plate { background: rgb(35 30 12 / 0.95); }
.name { font-weight: 600; font-size: 0.9rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 140px; }
.stack { font-variant-numeric: tabular-nums; color: var(--accent); font-weight: 700; }
.dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--success); margin-right: 2px; vertical-align: middle; }
.dot.offline { background: var(--muted); }
.dealer { position: absolute; top: -10px; right: -10px; width: 24px; height: 24px; }
.badge {
  position: absolute;
  left: 50%;
  bottom: -11px;
  transform: translateX(-50%);
  font-size: 0.7rem;
  font-weight: 700;
  text-transform: uppercase;
  padding: 1px 8px;
  border-radius: 99px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  white-space: nowrap;
}
.seat.winner .badge { background: var(--success); color: #04130a; border-color: transparent; }
.timer { height: 3px; background: var(--border); border-radius: 2px; margin-top: 4px; overflow: hidden; }
.timer-fill { height: 100%; }
.hand-name { font-size: 0.75rem; margin-top: 8px; color: var(--text); background: rgb(0 0 0 / 0.5); padding: 2px 8px; border-radius: 6px; }
</style>
