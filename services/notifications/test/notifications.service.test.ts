import type { Redis } from 'ioredis';
import { NotificationsService } from '../src/services/notifications.service';

/** Minimal in-memory stand-in for the Redis commands the service uses. */
function fakeRedis() {
  const lists = new Map<string, string[]>();
  const pipeline = {
    lpush(key: string, value: string) {
      lists.set(key, [value, ...(lists.get(key) ?? [])]);
      return pipeline;
    },
    ltrim(key: string, start: number, stop: number) {
      lists.set(key, (lists.get(key) ?? []).slice(start, stop + 1));
      return pipeline;
    },
    exec: async () => [],
  };
  return {
    redis: {
      multi: () => pipeline,
      lrange: async (key: string, start: number, stop: number) =>
        (lists.get(key) ?? []).slice(start, stop + 1),
    } as unknown as Redis,
  };
}

describe('NotificationsService', () => {
  it('lists the newest notification first', async () => {
    const { redis } = fakeRedis();
    const service = new NotificationsService(redis, 10);
    const userId = '2c9d1f3e-0000-4000-8000-000000000001';

    await service.record(userId, { type: 'order.created', orderId: 'order-1' });
    await service.record(userId, { type: 'order.created', orderId: 'order-2' });

    const feed = await service.list(userId);
    expect(feed.map((item) => item.orderId)).toEqual(['order-2', 'order-1']);
  });

  it('caps each feed at the configured retention', async () => {
    const { redis } = fakeRedis();
    const service = new NotificationsService(redis, 2);
    const userId = '2c9d1f3e-0000-4000-8000-000000000002';

    for (const orderId of ['a', 'b', 'c']) {
      await service.record(userId, { type: 'order.created', orderId });
    }

    expect((await service.list(userId)).map((item) => item.orderId)).toEqual(['c', 'b']);
  });
});
