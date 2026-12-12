/** SQLite's datetime('now') is "YYYY-MM-DD HH:MM:SS" in UTC; repositories expose ISO-8601 like Postgres does. */
export const toIso = (value) => (value ? `${value.replace(' ', 'T')}Z` : null);
