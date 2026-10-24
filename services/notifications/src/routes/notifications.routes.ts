import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { ValidationError } from '@app/common';
import type { NotificationsService } from '../services/notifications.service';

const notifySchema = z.object({
  userId: z.string().uuid(),
  type: z.string().min(1).max(64),
  orderId: z.string().uuid().optional(),
});

/** Internal only: reached via Cloud Map from orders. Not routed by the ALB. */
export function internalNotificationsRouter(service: NotificationsService): Router {
  const router = Router();

  router.post('/notify', async (req: Request, res: Response) => {
    const parsed = notifySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid notification');
    }
    const { userId, ...notification } = parsed.data;
    await service.record(userId, notification);
    res.status(202).end();
  });

  return router;
}

/** Public: the caller's own feed. Requires `requireUser` upstream to set res.locals.user. */
export function notificationsRouter(service: NotificationsService): Router {
  const router = Router();

  router.get('/', async (_req: Request, res: Response) => {
    const { id } = res.locals.user as { id: string };
    res.json({ notifications: await service.list(id) });
  });

  return router;
}
