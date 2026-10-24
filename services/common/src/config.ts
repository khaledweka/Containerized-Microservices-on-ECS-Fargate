import { z, type ZodTypeAny } from 'zod';

/**
 * Parses an env record against a service schema.
 * Fails fast at boot so misconfigured tasks never receive traffic.
 */
export function loadConfig<T extends ZodTypeAny>(
  schema: T,
  env: NodeJS.ProcessEnv = process.env,
): z.infer<T> {
  const result = schema.safeParse(env);
  if (!result.success) {
    const details = result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`Invalid configuration:\n${details.join('\n')}`);
  }
  return result.data;
}

/** Settings every service needs, regardless of which backing stores it uses. */
export const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

/** Settings for services that keep sessions or feeds in Redis. */
export const redisEnvSchema = z.object({
  REDIS_HOST: z.string().min(1),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_TLS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  REDIS_AUTH_TOKEN: z.string().optional(),
});

export const commonEnvSchema = baseEnvSchema.merge(redisEnvSchema);
