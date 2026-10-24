import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Redis } from 'ioredis';
import {
  errorHandler,
  healthRouter,
  requestLogger,
  requireUser,
  type ReadinessCheck,
} from '@app/common';
import type { NotificationsConfig } from './config';
import { internalNotificationsRouter, notificationsRouter } from './routes/notifications.routes';
import { NotificationsService } from './services/notifications.service';

export interface AppDependencies {
  config: NotificationsConfig;
  redis: Redis;
}

export function createApp({ config, redis }: AppDependencies): Express {
  const service = new NotificationsService(redis, config.NOTIFICATION_RETENTION);

  const readiness: ReadinessCheck[] = [
    { name: 'redis', check: async () => void (await redis.ping()) },
  ];

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(requestLogger);
  app.use(express.json({ limit: '16kb' }));

  app.use('/health', healthRouter(readiness));
  app.use('/internal', internalNotificationsRouter(service));
  app.use('/api/notifications', requireUser(config.AUTH_BASE_URL), notificationsRouter(service));
  app.use(errorHandler);

  return app;
}
