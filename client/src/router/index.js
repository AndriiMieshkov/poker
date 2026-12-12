import { createRouter, createWebHistory } from 'vue-router';
import { sessionReady, useAuth } from '@/stores/auth';
import LobbyView from '@/views/LobbyView.vue';

const routes = [
  { path: '/', name: 'lobby', component: LobbyView },
  { path: '/game/:id', name: 'game', component: () => import('@/views/BoardView.vue'), meta: { requiresAuth: true } },
  { path: '/profile', name: 'profile', component: () => import('@/views/ProfileView.vue'), meta: { requiresAuth: true } },
  { path: '/sign-in', name: 'sign-in', component: () => import('@/views/SignInView.vue'), meta: { guestOnly: true } },
  { path: '/register', name: 'register', component: () => import('@/views/RegisterView.vue'), meta: { guestOnly: true } },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];

const router = createRouter({ history: createWebHistory(), routes });

router.beforeEach(async (to) => {
  await sessionReady; // the first navigation waits for the refresh-cookie session restore
  const { isLoggedIn } = useAuth();
  if (to.meta.requiresAuth && !isLoggedIn.value) return { name: 'sign-in', query: { redirect: to.fullPath } };
  if (to.meta.guestOnly && isLoggedIn.value) return { name: 'lobby' };
  return true;
});

export default router;
