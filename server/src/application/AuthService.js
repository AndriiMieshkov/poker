import { randomUUID } from 'node:crypto';
import { ConflictError, NotFoundError, UnauthorizedError } from '../shared/errors.js';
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

export class AuthService {
  constructor({ users, passwordHasher, tokens }) {
    this.users = users;
    this.hasher = passwordHasher;
    this.tokens = tokens;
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

  /** @returns {{ id: string, nickname: string }} the authenticated principal */
  authenticate(token) {
    if (!token) throw new UnauthorizedError();
    return this.tokens.verify(token);
  }

  #session(user) {
    return { token: this.tokens.sign(user), user: toPublicUser(user) };
  }
}
