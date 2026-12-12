<template>
  <div class="container">
    <div class="card">
      <h1>{{ user?.nickname }}</h1>
      <p class="muted">{{ user?.email }} · member since {{ memberSince }}</p>
      <div v-if="user" class="stats">
        <div v-for="stat in stats" :key="stat.label" class="stat">
          <div class="value">{{ stat.value }}</div>
          <div class="muted">{{ stat.label }}</div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted } from 'vue';
import { useAuth } from '@/stores/auth';

const auth = useAuth();
const user = auth.user;

const memberSince = computed(() => (user.value?.createdAt ? new Date(`${user.value.createdAt}Z`).toLocaleDateString() : ''));
const stats = computed(() => {
  const s = user.value?.stats;
  if (!s) return [];
  const winRate = s.handsPlayed ? Math.round((s.handsWon / s.handsPlayed) * 100) : 0;
  return [
    { label: 'Hands played', value: s.handsPlayed },
    { label: 'Hands won', value: s.handsWon },
    { label: 'Win rate', value: `${winRate}%` },
    { label: 'Chips won', value: s.chipsWon.toLocaleString() },
    { label: 'Biggest pot', value: s.biggestPot.toLocaleString() },
  ];
});

onMounted(() => auth.refreshProfile().catch(() => {}));
</script>

<style scoped>
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; margin-top: 16px; }
.stat { background: var(--surface-2); border-radius: 8px; padding: 16px; }
.value { font-size: 1.6rem; font-weight: 700; }
</style>
