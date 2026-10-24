import type { Redis } from 'ioredis';

export interface Notification {
  type: string;
  orderId?: string;
  createdAt: string;
}

const KEY_PREFIX = 'notifications:';

/**
 * Per-user notification feed kept in a Redis list (newest first, capped).
 * Redis is shared across tasks, so any container can write or read any feed.
 */
export class NotificationsService {
  constructor(
    private readonly redis: Redis,
    private readonly retention: number,
  ) {}

  async record(userId: string, notification: Omit<Notification, 'createdAt'>): Promise<void> {
    const key = KEY_PREFIX + userId;
    const entry: Notification = { ...notification, createdAt: new Date().toISOString() };
    await this.redis
      .multi()
      .lpush(key, JSON.stringify(entry))
      .ltrim(key, 0, this.retention - 1)
      .exec();
  }

  async list(userId: string): Promise<Notification[]> {
    const raw = await this.redis.lrange(KEY_PREFIX + userId, 0, this.retention - 1);
    return raw.map((entry) => JSON.parse(entry) as Notification);
  }
}
