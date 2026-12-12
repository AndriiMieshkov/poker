import { computed, reactive, readonly } from 'vue';
import { api, configureHttp } from '@/api/http';

const STORAGE_KEY = 'poker.session';

function loadSession() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? { token: null, user: null };
  } catch {
    return { token: null, user: null };
  }
}

const state = reactive(loadSession());

function persist() {
  try {
    if (state.token) localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // storage unavailable (private mode) — session just won't survive a reload
  }
}

function setSession({ token, user }) {
  state.token = token;
  state.user = user;
  persist();
}

function logout() {
  setSession({ token: null, user: null });
}

configureHttp({ getToken: () => state.token, onUnauthorized: logout });

/** Module-level singleton store: one auth state shared by every component that calls useAuth(). */
export function useAuth() {
  return {
    state: readonly(state),
    isLoggedIn: computed(() => Boolean(state.token)),
    user: computed(() => state.user),
    token: () => state.token,
    async login(credentials) {
      setSession(await api.login(credentials));
    },
    async register(input) {
      setSession(await api.register(input));
    },
    async refreshProfile() {
      state.user = await api.me();
      persist();
      return state.user;
    },
    logout,
  };
}
