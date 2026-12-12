import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);
const KEY_LENGTH = 64;

/** scrypt password hashing (memory-hard, built into Node). Stored as `scrypt$<salt>$<hash>`. */
export const passwordHasher = {
  async hash(password) {
    const salt = randomBytes(16).toString('hex');
    const key = await scrypt(password, salt, KEY_LENGTH);
    return `scrypt$${salt}$${key.toString('hex')}`;
  },

  async verify(password, stored) {
    const [algorithm, salt, hash] = stored.split('$');
    if (algorithm !== 'scrypt' || !salt || !hash) return false;
    const expected = Buffer.from(hash, 'hex');
    const actual = await scrypt(password, salt, expected.length);
    return timingSafeEqual(expected, actual);
  },
};
