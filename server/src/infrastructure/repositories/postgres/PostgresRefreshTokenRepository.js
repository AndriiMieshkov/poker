const toToken = (row) => row && {
  id: row.id,
  userId: row.user_id,
  familyId: row.family_id,
  expiresAt: row.expires_at.getTime(),
  revokedAt: row.revoked_at?.getTime() ?? null,
  replacedBy: row.replaced_by,
};

export class PostgresRefreshTokenRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async create({ id, userId, familyId, tokenHash, expiresAt }) {
    await this.pool.query(
      `INSERT INTO refresh_tokens (id, user_id, family_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, userId, familyId, tokenHash, new Date(expiresAt)],
    );
  }

  async findByHash(tokenHash) {
    const { rows } = await this.pool.query('SELECT * FROM refresh_tokens WHERE token_hash = $1', [tokenHash]);
    return toToken(rows[0]) ?? null;
  }

  async revoke(id, replacedBy = null) {
    await this.pool.query(
      'UPDATE refresh_tokens SET revoked_at = now(), replaced_by = $1 WHERE id = $2 AND revoked_at IS NULL',
      [replacedBy, id],
    );
  }

  async revokeFamily(familyId) {
    await this.pool.query(
      'UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL',
      [familyId],
    );
  }
}
