import { computed, reactive, readonly } from 'vue';
import { api, configureHttp } from '@/api/http';

/**
 * The access token lives only in memory — never in localStorage, where any injected script
 * could read it. Page reloads restore the session through the httpOnly refresh cookie.
 */
const state = reactive({ accessToken: null, user: null });

/** Seconds since epoch when the JWT expires (no verification — the server does that). */
function expiryOf(token) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload.exp ?? 0;
  } catch {
    return 0;
  }
}

function setSession({ accessToken, user }) {
  state.accessToken = accessToken;
  state.user = user;
}

function clearSession() {
  state.accessToken = null;
  state.user = null;
}

let inflightRefresh = null;

/** Single-flight: concurrent callers share one /auth/refresh request (refresh tokens rotate!). */
function refresh() {
  inflightRefresh ??= api.refresh()
    .then((session) => {
      setSession(session);
      return true;
    })
    .catch(() => {
      clearSession();
      return false;
    })
    .finally(() => {
      inflightRefresh = null;
    });
  return inflightRefresh;
}

configureHttp({ getToken: () => state.accessToken, refresh });

/** Resolves once the initial session restore has finished (the router waits for it). */
export const sessionReady = refresh();

/** Module-level singleton store: one auth state shared by every component that calls useAuth(). */
export function useAuth() {
  return {
    state: readonly(state),
    isLoggedIn: computed(() => Boolean(state.accessToken)),
    user: computed(() => state.user),
    /** A token valid for at least 30 more seconds (refreshing first if needed), or null. */
    async freshToken() {
      if (state.accessToken && expiryOf(state.accessToken) * 1000 - Date.now() > 30_000) return state.accessToken;
      return (await refresh()) ? state.accessToken : null;
    },
    async login(credentials) {
      setSession(await api.login(credentials));
    },
    async register(input) {
      setSession(await api.register(input));
    },
    async refreshProfile() {
      state.user = await api.me();
      return state.user;
    },
    async logout() {
      await api.logout().catch(() => {});
      clearSession();
    },
  };
}
