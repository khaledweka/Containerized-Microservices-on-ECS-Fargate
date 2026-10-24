import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import {
  createSessionMiddleware,
  errorHandler,
  healthRouter,
  requestLogger,
  type ReadinessCheck,
} from '@app/common';
import { authRouter, internalRouter } from './routes/auth.routes';
import { UsersRepository } from './repositories/users.repository';
import { AuthService } from './services/auth.service';
import type { AuthConfig } from './config';

export interface AppDependencies {
  config: AuthConfig;
  pool: Pool;
  redis: Redis;
}

/** Composition root: wires dependencies into layers. Keeps the app testable. */
export function createApp({ config, pool, redis }: AppDependencies): Express {
  const users = new UsersRepository(pool);
  const service = new AuthService(users, config.BCRYPT_ROUNDS);

  const readiness: ReadinessCheck[] = [
    { name: 'postgres', check: () => users.ping() },
    { name: 'redis', check: async () => void (await redis.ping()) },
  ];

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(requestLogger);
  app.use(express.json({ limit: '16kb' }));
  app.use(
    createSessionMiddleware({
      secret: config.SESSION_SECRET,
      redis,
      ttlSeconds: config.SESSION_TTL_SECONDS,
      secureCookies: config.NODE_ENV === 'production',
    }),
  );

  app.use('/health', healthRouter(readiness));
  app.use('/api/auth', authRouter(service, users));
  app.use('/internal', internalRouter(users));
  app.use(errorHandler);

  return app;
}
