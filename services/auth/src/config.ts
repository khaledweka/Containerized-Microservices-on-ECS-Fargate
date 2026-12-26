import { baseEnvSchema, loadConfig, redisEnvSchema } from '@app/common';
import { z } from 'zod';

/** Settings the migration task needs. Kept separate so migrations don't require Redis or sessions. */
export const dbEnvSchema = z.object({
  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().int().positive().default(5432),
  DB_NAME: z.string().min(1),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().min(1),
});

export type DbConfig = z.infer<typeof dbEnvSchema>;

export const loadDbConfig = (): DbConfig => loadConfig(dbEnvSchema);

const authEnvSchema = baseEnvSchema
  .merge(redisEnvSchema)
  .merge(dbEnvSchema)
  .extend({
    SERVICE_NAME: z.literal('auth').default('auth'),
    SESSION_SECRET: z.string().min(32),
    SESSION_TTL_SECONDS: z.coerce.number().int().positive().default(3600),
    /** Browsers drop Secure cookies over plain HTTP, so this must match the ALB listener protocol. */
    COOKIE_SECURE: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
    BCRYPT_ROUNDS: z.coerce.number().int().min(10).default(12),
  });

export type AuthConfig = z.infer<typeof authEnvSchema>;

export const loadAuthConfig = (): AuthConfig => loadConfig(authEnvSchema);
