<template>
  <div class="board-page">
    <div v-if="fatalError" class="container">
      <div class="card center">
        <h2>Can't join this table</h2>
        <p class="muted">{{ fatalError }}</p>
        <RouterLink to="/" class="btn btn-primary">Back to lobby</RouterLink>
      </div>
    </div>

    <template v-else>
      <div class="toolbar">
        <div>
          <strong>{{ state?.room.name ?? 'Connecting…' }}</strong>
          <span v-if="state" class="muted">
            · Hand #{{ state.handNumber }} · Blinds {{ state.blinds.small }}/{{ state.blinds.big }}
          </span>
          <span v-if="status !== 'open'" class="conn">{{ status }}…</span>
        </div>
        <div class="toolbar-actions">
          <button class="btn btn-ghost" @click="copyLink">{{ copied ? 'Copied!' : 'Copy invite link' }}</button>
          <button class="btn btn-danger" @click="leaveTable">Leave</button>
        </div>
      </div>

      <div class="layout">
        <div class="table-area">
          <div class="table">
            <div class="felt">
              <div class="center-info">
                <div v-if="state?.pot" class="pot">Pot {{ state.pot.toLocaleString() }}</div>
                <div class="board">
                  <PlayingCard v-for="card in state?.board ?? []" :key="card" :code="card" />
                </div>
                <div class="status-line">{{ centerMessage }}</div>
                <button v-if="state?.me.canStart" class="btn btn-primary" @click="start">Start game</button>
              </div>

              <div
                v-for="seat in seats"
                :key="seat.player.id"
                class="seat-slot"
                :style="seat.position"
              >
                <PlayerSeat
                  :player="seat.player"
                  :is-me="seat.player.id === state.me.id"
                  :is-dealer="seat.player.id === state.dealerId"
                  :is-actor="seat.player.id === state.actorId"
                  :deadline="state.turnDeadline"
                  :win-amount="winnings[seat.player.id] ?? 0"
                  :showdown-hand="showdownHands[seat.player.id] ?? null"
                />
              </div>
              <div
                v-for="seat in seats.filter((s) => s.player.streetBet > 0)"
                :key="`bet-${seat.player.id}`"
                class="bet"
                :style="seat.betPosition"
              >
                {{ seat.player.streetBet.toLocaleString() }}
              </div>
            </div>
          </div>
        </div>

        <GameLog class="log-panel" :entries="state?.log ?? []" />
      </div>

      <ActionBar
        :legal="state?.me.legalActions"
        :pot="state?.pot ?? 0"
        :current-bet="state?.currentBet ?? 0"
        :waiting-text="waitingText"
        @act="act"
      />

      <div v-if="error" class="toast" role="alert">{{ error }}</div>
    </template>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ActionBar from '@/components/ActionBar.vue';
import GameLog from '@/components/GameLog.vue';
import PlayerSeat from '@/components/PlayerSeat.vue';
import PlayingCard from '@/components/PlayingCard.vue';
import { useGameSocket } from '@/composables/useGameSocket';
import { useAuth } from '@/stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuth();
const { state, status, error, fatalError, start, act, leave } = useGameSocket(route.params.id, auth.freshToken);

/** Seats laid out on an ellipse, rotated so the viewer always sits at the bottom. */
const seats = computed(() => {
  if (!state.value) return [];
  const players = state.value.players;
  const myIndex = Math.max(0, players.findIndex((p) => p.id === state.value.me.id));
  return players.map((player, i) => {
    const slot = (i - myIndex + players.length) % players.length;
    const angle = Math.PI / 2 + (slot * 2 * Math.PI) / players.length;
    const at = (rx, ry) => ({ left: `${50 + rx * Math.cos(angle)}%`, top: `${50 + ry * Math.sin(angle)}%` });
    return { player, position: at(50, 50), betPosition: at(30, 28) };
  });
});

const result = computed(() => state.value?.lastResult);
const winnings = computed(() => Object.fromEntries((result.value?.winners ?? []).map((w) => [w.id, w.amount])));
const showdownHands = computed(() => Object.fromEntries((result.value?.showdown ?? []).map((s) => [s.id, s.hand])));

const centerMessage = computed(() => {
  const s = state.value;
  if (!s) return '';
  if (s.status === 'finished') return s.winner ? `🏆 ${s.winner.name} wins the game!` : 'Game over';
  if (s.phase === 'WAITING') {
    if (s.players.length < 2) return 'Waiting for players… share the invite link';
    return s.me.isHost ? 'Ready when you are' : 'Waiting for the host to start';
  }
  if (s.phase === 'COMPLETE') {
    const pot = s.lastResult?.pots[0];
    if (!pot) return '';
    return pot.hand ? `${pot.winners.map((w) => w.name).join(' & ')} — ${pot.hand}` : `${pot.winners[0].name} takes it`;
  }
  return '';
});

const waitingText = computed(() => {
  const s = state.value;
  if (!s) return 'Connecting…';
  if (!s.me.seated) return 'Spectating';
  if (s.phase === 'COMPLETE' && s.nextHandAt) return 'Next hand starting soon…';
  if (s.actorId) return `Waiting for ${s.players.find((p) => p.id === s.actorId)?.name}…`;
  return '';
});

const copied = ref(false);
async function copyLink() {
  try {
    await navigator.clipboard.writeText(location.href);
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 1500);
  } catch {
    // clipboard blocked — the URL is visible in the address bar anyway
  }
}

function leaveTable() {
  leave();
  router.push('/');
}
</script>

<style scoped>
.board-page { display: flex; flex-direction: column; height: calc(100vh - 61px); }
.center { text-align: center; }
.toolbar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; padding: 8px 16px; }
.toolbar-actions { display: flex; gap: 8px; }
.conn { margin-left: 8px; color: var(--accent); text-transform: capitalize; }

.layout { flex: 1; display: grid; grid-template-columns: 1fr 260px; gap: 12px; padding: 0 16px 12px; min-height: 0; }
.table-area { display: flex; align-items: center; justify-content: center; min-height: 0; padding: 70px 80px; }
.table {
  width: 100%;
  max-width: 900px;
  aspect-ratio: 2 / 1;
  border-radius: 999px;
  padding: 14px;
  background: linear-gradient(145deg, #7a4f2a, var(--rim));
  box-shadow: 0 20px 50px rgb(0 0 0 / 0.5), inset 0 2px 4px rgb(255 255 255 / 0.15);
}
.felt {
  position: relative;
  width: 100%;
  height: 100%;
  border-radius: 999px;
  background: radial-gradient(ellipse at center, var(--felt) 0%, var(--felt-dark) 100%);
  box-shadow: inset 0 0 40px rgb(0 0 0 / 0.5);
}
.center-info {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
}
.pot { font-weight: 700; background: rgb(0 0 0 / 0.35); padding: 4px 14px; border-radius: 99px; }
.board { display: flex; gap: 6px; min-height: 10px; }
.status-line { font-weight: 600; text-shadow: 0 1px 2px rgb(0 0 0 / 0.6); text-align: center; padding: 0 20px; }
.seat-slot { position: absolute; transform: translate(-50%, -50%); z-index: 2; }
.bet {
  position: absolute;
  transform: translate(-50%, -50%);
  font-size: 0.8rem;
  font-weight: 700;
  padding: 2px 10px;
  border-radius: 99px;
  background: rgb(0 0 0 / 0.55);
  border: 2px dashed var(--accent);
}
.log-panel { min-height: 0; max-height: 100%; }
.toast {
  position: fixed;
  bottom: 90px;
  left: 50%;
  transform: translateX(-50%);
  background: var(--danger);
  color: #fff;
  padding: 10px 16px;
  border-radius: 8px;
  box-shadow: 0 8px 20px rgb(0 0 0 / 0.4);
}

@media (max-width: 900px) {
  .layout { grid-template-columns: 1fr; }
  .log-panel { display: none; }
  .table-area { padding: 60px 50px; }
}
</style>
