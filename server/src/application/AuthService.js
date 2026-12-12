import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ConflictError, NotFoundError, UnauthorizedError } from '../shared/errors.ts';
import { validate } from '../shared/validate.js';

const registerSchema = {
  nickname: {
    type: 'string', required: true, trim: true, min: 3, max: 20,
    pattern: /^[\p{L}\p{N}_-]+$/u, patternMessage: 'may contain letters, digits, "_" and "-" only',
  },
  email: {
    type: 'string', required: true, trim: true, lowercase: true, max: 254,
    pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, patternMessage: 'must be a valid email',
  },
  password: { type: 'string', required: true, min: 8, max: 128 },
};

const loginSchema = {
  email: { type: 'string', required: true, trim: true, lowercase: true },
  password: { type: 'string', required: true },
};

/** Strips the password hash: the only shape of a user that ever leaves the service. */
export const toPublicUser = ({ passwordHash, ...user }) => user; // eslint-disable-line no-unused-vars

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

/** A refresh token revoked this recently was probably just rotated by a concurrent request (another tab). */
const ROTATION_GRACE_MS = 10_000;

/**
 * Sessions = short-lived JWT access token (sent as a Bearer header, kept in memory by the client)
 * + long-lived opaque refresh token (httpOnly cookie, stored hashed). Refresh tokens rotate on
 * every use; presenting an already-rotated token means it was stolen, so the whole family
 * (every token descended from that login) is revoked.
 */
export class AuthService {
  constructor({ users, refreshTokens, passwordHasher, tokens, refreshTokenTtlMs, clock = Date.now }) {
    this.users = users;
    this.refreshTokens = refreshTokens;
    this.hasher = passwordHasher;
    this.tokens = tokens;
    this.refreshTokenTtlMs = refreshTokenTtlMs;
    this.clock = clock;
  }

  async register(input) {
    const { nickname, email, password } = validate(registerSchema, input);
    if (await this.users.findByEmail(email)) throw new ConflictError('Email is already registered');
    if (await this.users.findByNickname(nickname)) throw new ConflictError('Nickname is taken');

    const user = await this.users.create({
      id: randomUUID(),
      nickname,
      email,
      passwordHash: await this.hasher.hash(password),
    });
    return this.#session(user);
  }

  async login(input) {
    const { email, password } = validate(loginSchema, input);
    const user = await this.users.findByEmail(email);
    // Same error for unknown email and wrong password: don't reveal which accounts exist.
    if (!user || !(await this.hasher.verify(password, user.passwordHash))) {
      throw new UnauthorizedError('Invalid email or password');
    }
    return this.#session(user);
  }

  async getProfile(userId) {
    const user = await this.users.findById(userId);
    if (!user) throw new NotFoundError('User not found');
    return toPublicUser(user);
  }

  async leaderboard() {
    const users = await this.users.leaderboard(10);
    return users.map(({ id, nickname, stats }) => ({ id, nickname, ...stats }));
  }

  /** Exchanges a refresh token for a new session, rotating the refresh token. */
  async refresh(rawToken) {
    if (!rawToken) throw new UnauthorizedError('No session');
    const record = await this.refreshTokens.findByHash(sha256(rawToken));
    if (!record) throw new UnauthorizedError('Session expired');

    if (record.revokedAt !== null) {
      if (this.clock() - record.revokedAt > ROTATION_GRACE_MS) {
        await this.refreshTokens.revokeFamily(record.familyId); // reuse detected
      }
      throw new UnauthorizedError('Session revoked');
    }
    if (record.expiresAt <= this.clock()) throw new UnauthorizedError('Session expired');

    const user = await this.users.findById(record.userId);
    if (!user) throw new UnauthorizedError('Session expired');
    return this.#session(user, record);
  }

  async logout(rawToken) {
    if (!rawToken) return;
    const record = await this.refreshTokens.findByHash(sha256(rawToken));
    if (record) await this.refreshTokens.revokeFamily(record.familyId);
  }

  /** @returns {{ id: string, nickname: string }} the authenticated principal */
  authenticate(accessToken) {
    if (!accessToken) throw new UnauthorizedError();
    return this.tokens.verify(accessToken);
  }

  async #session(user, previous = null) {
    const value = randomBytes(32).toString('base64url');
    const id = randomUUID();
    const expiresAt = this.clock() + this.refreshTokenTtlMs;
    await this.refreshTokens.create({
      id,
      userId: user.id,
      familyId: previous?.familyId ?? randomUUID(),
      tokenHash: sha256(value),
      expiresAt,
    });
    if (previous) await this.refreshTokens.revoke(previous.id, id);
    return {
      accessToken: this.tokens.sign(user),
      user: toPublicUser(user),
      refreshToken: { value, expiresAt },
    };
  }
}
