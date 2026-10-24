import { z } from 'zod';
import { loadConfig } from '../src/config';

describe('loadConfig', () => {
  const schema = z.object({
    REDIS_HOST: z.string().min(1),
    REDIS_PORT: z.coerce.number().int().default(6379),
  });

  it('parses and coerces values from the environment', () => {
    const config = loadConfig(schema, { REDIS_HOST: 'cache.internal', REDIS_PORT: '6380' });

    expect(config).toEqual({ REDIS_HOST: 'cache.internal', REDIS_PORT: 6380 });
  });

  it('fails fast and names every invalid variable', () => {
    expect(() => loadConfig(schema, {})).toThrow(/REDIS_HOST/);
  });
});
