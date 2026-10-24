import { commonEnvSchema, loadConfig } from '@app/common';
import { z } from 'zod';

const notificationsEnvSchema = commonEnvSchema.extend({
  SERVICE_NAME: z.literal('notifications').default('notifications'),
  AUTH_BASE_URL: z.string().url(),
  NOTIFICATION_RETENTION: z.coerce.number().int().positive().default(100),
});

export type NotificationsConfig = z.infer<typeof notificationsEnvSchema>;

export const loadNotificationsConfig = (): NotificationsConfig =>
  loadConfig(notificationsEnvSchema);
