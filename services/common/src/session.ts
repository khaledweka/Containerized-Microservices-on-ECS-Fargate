import RedisStore from 'connect-redis';
import session from 'express-session';
import { Redis } from 'ioredis';

export interface RedisConfig {
  REDIS_HOST: string;
  REDIS_PORT: number;
  REDIS_TLS: boolean;
  REDIS_AUTH_TOKEN?: string | undefined;
}

export function createRedisClient(config: RedisConfig): Redis {
  return new Redis({
    host: config.REDIS_HOST,
    port: config.REDIS_PORT,
    password: config.REDIS_AUTH_TOKEN,
    tls: config.REDIS_TLS ? {} : undefined,
    maxRetriesPerRequest: 3,
  });
}

export interface SessionOptions {
  secret: string;
  redis: Redis;
  ttlSeconds: number;
  secureCookies: boolean;
}

/**
 * Sessions live in Redis so any stateless task can serve any request.
 * Rolling expiry keeps active users signed in.
 */
export function createSessionMiddleware(options: SessionOptions) {
  return session({
    name: 'sid',
    secret: options.secret,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    store: new RedisStore({ client: options.redis, prefix: 'sess:', ttl: options.ttlSeconds }),
    cookie: {
      httpOnly: true,
      secure: options.secureCookies,
      sameSite: 'lax',
      maxAge: options.ttlSeconds * 1000,
    },
  });
}
