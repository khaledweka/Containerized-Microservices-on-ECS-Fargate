import { callService, logger, NotFoundError } from '@app/common';
import type { OrdersRepository, Order } from '../repositories/orders.repository';

export interface NotificationClient {
  orderCreated(userId: string, orderId: string): Promise<void>;
}

export class OrdersService {
  constructor(
    private readonly orders: OrdersRepository,
    private readonly notifications: NotificationClient,
  ) {}

  async placeOrder(userId: string, item: string, quantity: number): Promise<Order> {
    const order = await this.orders.create(userId, item, quantity);
    // Best-effort: the order is already committed, so a notification outage must not fail the request.
    await this.notifications.orderCreated(userId, order.id).catch((err: unknown) => {
      logger.warn({ err, orderId: order.id }, 'order notification failed');
    });
    return order;
  }

  listOrders(userId: string): Promise<Order[]> {
    return this.orders.listForUser(userId);
  }

  async getOrder(userId: string, orderId: string): Promise<Order> {
    const order = await this.orders.findForUser(userId, orderId);
    if (!order) {
      throw new NotFoundError('Order not found');
    }
    return order;
  }
}

/** HTTP adapter for the notifications service, reached through Cloud Map DNS. */
export class HttpNotificationClient implements NotificationClient {
  constructor(private readonly baseUrl: string) {}

  async orderCreated(userId: string, orderId: string): Promise<void> {
    await callService(`${this.baseUrl}/internal/notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId, type: 'order.created', orderId }),
    });
  }
}
