import jwt from 'jsonwebtoken';
import { UnauthorizedError } from '../../shared/errors.ts';

export class TokenService {
  constructor({ secret, expiresIn }) {
    this.secret = secret;
    this.expiresIn = expiresIn;
  }

  sign(user) {
    return jwt.sign({ sub: user.id, nickname: user.nickname }, this.secret, {
      expiresIn: this.expiresIn,
      algorithm: 'HS256',
    });
  }

  /** @returns {{ id: string, nickname: string }} */
  verify(token) {
    try {
      const payload = jwt.verify(token, this.secret, { algorithms: ['HS256'] });
      return { id: payload.sub, nickname: payload.nickname };
    } catch {
      throw new UnauthorizedError('Invalid or expired token');
    }
  }
}
