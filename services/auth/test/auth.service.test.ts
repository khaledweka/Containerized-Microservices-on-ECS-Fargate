import { compare, hash } from 'bcryptjs';
import { ConflictError, UnauthorizedError } from '@app/common';
import { AuthService } from '../src/services/auth.service';
import type { UserRecord, UsersRepository } from '../src/repositories/users.repository';

const ROUNDS = 4; // Low cost keeps the suite fast; production uses BCRYPT_ROUNDS >= 12.

function fakeRepository(overrides: Partial<UsersRepository> = {}): UsersRepository {
  return {
    insert: jest.fn(),
    findByEmail: jest.fn(),
    findById: jest.fn(),
    ping: jest.fn(),
    ...overrides,
  } as unknown as UsersRepository;
}

describe('AuthService', () => {
  describe('register', () => {
    it('stores a bcrypt hash, never the plain password', async () => {
      const insert = jest.fn(async (email: string, passwordHash: string): Promise<UserRecord> => ({
        id: 'user-1',
        email,
        passwordHash,
      }));
      const service = new AuthService(fakeRepository({ insert }), ROUNDS);

      const user = await service.register('ada@example.com', 'correct horse');

      const storedHash = insert.mock.calls[0]?.[1] as string;
      expect(storedHash).not.toBe('correct horse');
      await expect(compare('correct horse', storedHash)).resolves.toBe(true);
      expect(user).toEqual({ id: 'user-1', email: 'ada@example.com' });
      expect(user).not.toHaveProperty('passwordHash');
    });

    it('reports a conflict when the email already exists', async () => {
      const service = new AuthService(
        fakeRepository({ insert: jest.fn().mockResolvedValue(null) }),
        ROUNDS,
      );

      await expect(service.register('ada@example.com', 'correct horse')).rejects.toBeInstanceOf(
        ConflictError,
      );
    });
  });

  describe('authenticate', () => {
    it('returns the user for the correct password', async () => {
      const passwordHash = await hash('correct horse', ROUNDS);
      const findByEmail = jest
        .fn()
        .mockResolvedValue({ id: 'user-1', email: 'ada@example.com', passwordHash });
      const service = new AuthService(fakeRepository({ findByEmail }), ROUNDS);

      await expect(service.authenticate('ada@example.com', 'correct horse')).resolves.toEqual({
        id: 'user-1',
        email: 'ada@example.com',
      });
    });

    it('gives the same error for a wrong password and an unknown email', async () => {
      const passwordHash = await hash('correct horse', ROUNDS);
      const findByEmail = jest.fn(async (email: string) =>
        email === 'ada@example.com' ? { id: 'user-1', email, passwordHash } : null,
      );
      const service = new AuthService(fakeRepository({ findByEmail }), ROUNDS);

      const expected = new UnauthorizedError('Invalid email or password');

      await expect(service.authenticate('ada@example.com', 'wrong')).rejects.toThrow(expected);
      await expect(service.authenticate('nobody@example.com', 'anything')).rejects.toThrow(
        expected,
      );
    });
  });
});
