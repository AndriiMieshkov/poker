const toToken = (row) => (row ? {
  id: row.id,
  userId: row.user_id,
  familyId: row.family_id,
  expiresAt: Date.parse(row.expires_at),
  revokedAt: row.revoked_at ? Date.parse(row.revoked_at) : null,
  replacedBy: row.replaced_by,
} : null);

/** Stores only SHA-256 hashes of refresh tokens: a leaked database can't be replayed. */
export class SqliteRefreshTokenRepository {
  constructor(db) {
    this.statements = {
      insert: db.prepare(`
        INSERT INTO refresh_tokens (id, user_id, family_id, token_hash, expires_at)
        VALUES (?, ?, ?, ?, ?)`),
      byHash: db.prepare('SELECT * FROM refresh_tokens WHERE token_hash = ?'),
      revoke: db.prepare(`
        UPDATE refresh_tokens SET revoked_at = ?, replaced_by = ?
        WHERE id = ? AND revoked_at IS NULL`),
      revokeFamily: db.prepare(`
        UPDATE refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL`),
    };
  }

  async create({ id, userId, familyId, tokenHash, expiresAt }) {
    this.statements.insert.run(id, userId, familyId, tokenHash, new Date(expiresAt).toISOString());
  }

  async findByHash(tokenHash) {
    return toToken(this.statements.byHash.get(tokenHash));
  }

  async revoke(id, replacedBy = null) {
    this.statements.revoke.run(new Date().toISOString(), replacedBy, id);
  }

  async revokeFamily(familyId) {
    this.statements.revokeFamily.run(new Date().toISOString(), familyId);
  }
}
