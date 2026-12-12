<template>
  <header class="header">
    <RouterLink to="/" class="logo">♠ SuperPoker</RouterLink>
    <nav class="nav">
      <template v-if="auth.isLoggedIn.value">
        <RouterLink to="/profile" class="user">{{ auth.user.value?.nickname }}</RouterLink>
        <button class="btn btn-ghost" @click="signOut">Sign out</button>
      </template>
      <template v-else>
        <RouterLink to="/sign-in" class="btn btn-ghost">Sign in</RouterLink>
        <RouterLink to="/register" class="btn btn-primary">Register</RouterLink>
      </template>
    </nav>
  </header>
</template>

<script setup>
import { useRouter } from 'vue-router';
import { useAuth } from '@/stores/auth';

const auth = useAuth();
const router = useRouter();

async function signOut() {
  await auth.logout();
  router.push('/');
}
</script>

<style scoped>
.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
.logo {
  font-weight: 800;
  font-size: 1.2rem;
  color: var(--text);
  text-decoration: none;
  letter-spacing: 0.02em;
}
.nav { display: flex; align-items: center; gap: 8px; }
.nav a.btn { text-decoration: none; }
.user { color: var(--text); font-weight: 600; text-decoration: none; padding: 0 8px; }
</style>
