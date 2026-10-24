import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { ValidationError } from '@app/common';
import type { OrdersService } from '../services/orders.service';

const createOrderSchema = z.object({
  item: z.string().trim().min(1).max(200),
  quantity: z.number().int().positive().max(1000),
});

const orderIdSchema = z.string().uuid();

interface AuthenticatedLocals {
  user: { id: string };
}

export function ordersRouter(service: OrdersService): Router {
  const router = Router();

  router.post('/', async (req: Request, res: Response) => {
    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid order');
    }
    const { id } = (res.locals as AuthenticatedLocals).user;
    const order = await service.placeOrder(id, parsed.data.item, parsed.data.quantity);
    res.status(201).json({ order });
  });

  router.get('/', async (_req: Request, res: Response) => {
    const { id } = (res.locals as AuthenticatedLocals).user;
    res.json({ orders: await service.listOrders(id) });
  });

  router.get('/:orderId', async (req: Request, res: Response) => {
    const orderId = orderIdSchema.safeParse(req.params.orderId);
    if (!orderId.success) {
      throw new ValidationError('orderId must be a UUID');
    }
    const { id } = (res.locals as AuthenticatedLocals).user;
    res.json({ order: await service.getOrder(id, orderId.data) });
  });

  return router;
}
