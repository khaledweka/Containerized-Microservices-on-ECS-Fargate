import { Router } from 'express';

export interface ReadinessCheck {
  name: string;
  check: () => Promise<void>;
}

/**
 * /health/live: process is up (container HEALTHCHECK).
 * /health/ready: dependencies reachable (ALB target group health check).
 */
export function healthRouter(checks: ReadinessCheck[]): Router {
  const router = Router();

  router.get('/live', (_req, res) => {
    res.json({ status: 'ok' });
  });

  router.get('/ready', async (_req, res) => {
    const results = await Promise.all(
      checks.map(async ({ name, check }) => {
        try {
          await check();
          return { name, ok: true };
        } catch {
          return { name, ok: false };
        }
      }),
    );
    const healthy = results.every((result) => result.ok);
    res.status(healthy ? 200 : 503).json({ status: healthy ? 'ok' : 'degraded', checks: results });
  });

  return router;
}
