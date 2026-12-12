<template>
  <div class="container lobby">
    <section class="hero">
      <h1>No-Limit Texas Hold'em</h1>
      <p class="muted">Create a table, share the link, play in real time with 2–6 friends.</p>
    </section>

    <div class="grid">
      <section class="card">
        <h2>Open tables</h2>
        <div v-if="error" class="error-banner">{{ error }}</div>
        <p v-if="!rooms.length" class="muted">No open tables yet — create the first one.</p>
        <ul class="rooms">
          <li v-for="room in rooms" :key="room.id" class="room">
            <div>
              <strong>{{ room.name }}</strong>
              <div class="muted small">
                Host {{ room.hostName }} · blinds {{ room.smallBlind }}/{{ room.bigBlind }} ·
                {{ room.playerCount }}/{{ room.maxPlayers }} seated
              </div>
            </div>
            <span class="badge" :class="room.status">{{ room.status }}</span>
            <button class="btn" :disabled="room.playerCount >= room.maxPlayers" @click="open(room.id)">
              {{ room.status === 'playing' ? 'Join next hand' : 'Join' }}
            </button>
          </li>
        </ul>
      </section>

      <aside class="side">
        <form class="card" @submit.prevent="createRoom">
          <h2>New table</h2>
          <div class="field">
            <label for="room-name">Table name</label>
            <input id="room-name" v-model.trim="roomName" class="input" maxlength="40" placeholder="Friday night" />
          </div>
          <button class="btn btn-primary full" :disabled="!roomName || creating">Create table</button>
          <p v-if="!auth.isLoggedIn.value" class="muted small">You'll be asked to sign in first.</p>
        </form>

        <form class="card" @submit.prevent="open(joinId)">
          <h2>Join by ID</h2>
          <div class="field">
            <label for="room-id">Table ID</label>
            <input id="room-id" v-model.trim="joinId" class="input" placeholder="Paste an ID" />
          </div>
          <button class="btn full" :disabled="!joinId">Join</button>
        </form>

        <section v-if="leaders.length" class="card">
          <h2>Leaderboard</h2>
          <ol class="leaders">
            <li v-for="u in leaders" :key="u.id">
              <span>{{ u.nickname }}</span>
              <span class="muted">{{ u.chipsWon.toLocaleString() }}</span>
            </li>
          </ol>
        </section>
      </aside>
    </div>
  </div>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '@/api/http';
import { useAuth } from '@/stores/auth';

const auth = useAuth();
const router = useRouter();
const rooms = ref([]);
const leaders = ref([]);
const roomName = ref('');
const joinId = ref('');
const creating = ref(false);
const error = ref(null);
let poll;

async function refresh() {
  try {
    [rooms.value, leaders.value] = await Promise.all([api.listRooms(), api.leaderboard()]);
    error.value = null;
  } catch {
    error.value = 'Cannot reach the game server.';
  }
}

function open(id) {
  router.push({ name: 'game', params: { id } });
}

async function createRoom() {
  if (!auth.isLoggedIn.value) return router.push({ name: 'sign-in', query: { redirect: '/' } });
  creating.value = true;
  try {
    const room = await api.createRoom({ name: roomName.value });
    open(room.id);
  } catch (err) {
    error.value = err.message;
  } finally {
    creating.value = false;
  }
}

onMounted(() => {
  refresh();
  poll = setInterval(refresh, 5000);
});
onBeforeUnmount(() => clearInterval(poll));
</script>

<style scoped>
.hero { margin-bottom: 20px; }
.grid { display: grid; grid-template-columns: 1fr 300px; gap: 16px; align-items: start; }
.side { display: flex; flex-direction: column; gap: 16px; }
.rooms { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.room {
  display: grid;
  grid-template-columns: 1fr auto auto;
  align-items: center;
  gap: 12px;
  padding: 12px;
  border-radius: 8px;
  background: var(--surface-2);
}
.small { font-size: 0.85rem; }
.full { width: 100%; }
.badge { font-size: 0.75rem; text-transform: uppercase; padding: 3px 8px; border-radius: 99px; background: var(--border); }
.badge.playing { background: color-mix(in srgb, var(--success) 30%, transparent); }
.leaders { margin: 0; padding-left: 20px; }
.leaders li { padding: 4px 0; }
.leaders li { display: list-item; }
.leaders li span:last-child { float: right; }
@media (max-width: 760px) {
  .grid { grid-template-columns: 1fr; }
  .room { grid-template-columns: 1fr auto; }
  .room .badge { display: none; }
}
</style>
