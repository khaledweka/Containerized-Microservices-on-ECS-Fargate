import { baseEnvSchema, loadConfig } from '@app/common';
import { z } from 'zod';

/** Settings the migration task needs. */
export const dbEnvSchema = z.object({
  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().int().positive().default(5432),
  DB_NAME: z.string().min(1),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().min(1),
});

export type DbConfig = z.infer<typeof dbEnvSchema>;

export const loadDbConfig = (): DbConfig => loadConfig(dbEnvSchema);

// Orders keeps no sessions or caches locally, so it does not depend on Redis.
const ordersEnvSchema = baseEnvSchema.merge(dbEnvSchema).extend({
  SERVICE_NAME: z.literal('orders').default('orders'),
  AUTH_BASE_URL: z.string().url(),
  NOTIFICATIONS_BASE_URL: z.string().url(),
});

export type OrdersConfig = z.infer<typeof ordersEnvSchema>;

export const loadOrdersConfig = (): OrdersConfig => loadConfig(ordersEnvSchema);
