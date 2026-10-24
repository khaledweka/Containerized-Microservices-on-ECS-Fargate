import { hash, compare } from 'bcryptjs';
import { ConflictError, UnauthorizedError } from '@app/common';
import type { UserRecord, UsersRepository } from '../repositories/users.repository';

export interface AuthUser {
  id: string;
  email: string;
}

export class AuthService {
  constructor(
    private readonly users: UsersRepository,
    private readonly bcryptRounds: number,
  ) {}

  async register(email: string, password: string): Promise<AuthUser> {
    const passwordHash = await hash(password, this.bcryptRounds);
    const created = await this.users.insert(email, passwordHash);
    if (!created) {
      throw new ConflictError('Email already registered');
    }
    return toAuthUser(created);
  }

  /** Same error for unknown email and wrong password to avoid account enumeration. */
  async authenticate(email: string, password: string): Promise<AuthUser> {
    const user = await this.users.findByEmail(email);
    const passwordMatches = user ? await compare(password, user.passwordHash) : false;
    if (!user || !passwordMatches) {
      throw new UnauthorizedError('Invalid email or password');
    }
    return toAuthUser(user);
  }
}

function toAuthUser(user: UserRecord): AuthUser {
  return { id: user.id, email: user.email };
}
