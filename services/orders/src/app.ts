import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Pool } from 'pg';
import {
  errorHandler,
  healthRouter,
  requestLogger,
  requireUser,
  type ReadinessCheck,
} from '@app/common';
import type { OrdersConfig } from './config';
import { OrdersRepository } from './repositories/orders.repository';
import { ordersRouter } from './routes/orders.routes';
import { HttpNotificationClient, OrdersService } from './services/orders.service';

export interface AppDependencies {
  config: OrdersConfig;
  pool: Pool;
}

/** Composition root. Every route under /api/orders requires a valid session via auth. */
export function createApp({ config, pool }: AppDependencies): Express {
  const repository = new OrdersRepository(pool);
  const service = new OrdersService(
    repository,
    new HttpNotificationClient(config.NOTIFICATIONS_BASE_URL),
  );

  const readiness: ReadinessCheck[] = [{ name: 'postgres', check: () => repository.ping() }];

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(requestLogger);
  app.use(express.json({ limit: '16kb' }));

  app.use('/health', healthRouter(readiness));
  app.use('/api/orders', requireUser(config.AUTH_BASE_URL), ordersRouter(service));
  app.use(errorHandler);

  return app;
}
