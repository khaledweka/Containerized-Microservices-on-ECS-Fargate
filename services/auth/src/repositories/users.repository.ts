import type { Pool } from 'pg';

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
}

/** Owns all SQL for the auth schema. Services never build queries. */
export class UsersRepository {
  constructor(private readonly pool: Pool) {}

  async insert(email: string, passwordHash: string): Promise<UserRecord | null> {
    const result = await this.pool.query<{ id: string; email: string; password_hash: string }>(
      `INSERT INTO auth.users (email, password_hash) VALUES ($1, $2)
       ON CONFLICT (email) DO NOTHING
       RETURNING id, email, password_hash`,
      [email, passwordHash],
    );
    return result.rows[0] ? toRecord(result.rows[0]) : null;
  }

  async findByEmail(email: string): Promise<UserRecord | null> {
    const result = await this.pool.query<{ id: string; email: string; password_hash: string }>(
      'SELECT id, email, password_hash FROM auth.users WHERE email = $1',
      [email],
    );
    return result.rows[0] ? toRecord(result.rows[0]) : null;
  }

  async findById(id: string): Promise<Omit<UserRecord, 'passwordHash'> | null> {
    const result = await this.pool.query<{ id: string; email: string }>(
      'SELECT id, email FROM auth.users WHERE id = $1',
      [id],
    );
    return result.rows[0] ?? null;
  }

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }
}

function toRecord(row: { id: string; email: string; password_hash: string }): UserRecord {
  return { id: row.id, email: row.email, passwordHash: row.password_hash };
}
