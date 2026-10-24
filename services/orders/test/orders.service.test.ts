import { NotFoundError } from '@app/common';
import type { Order, OrdersRepository } from '../src/repositories/orders.repository';
import { OrdersService, type NotificationClient } from '../src/services/orders.service';

const order: Order = {
  id: '6f1c8c2e-9a8b-4d1f-8f0e-111111111111',
  userId: 'user-1',
  item: 'keyboard',
  quantity: 2,
  status: 'created',
  createdAt: '2026-10-24T00:00:00.000Z',
};

function fakeRepository(overrides: Partial<OrdersRepository> = {}): OrdersRepository {
  return {
    create: jest.fn().mockResolvedValue(order),
    listForUser: jest.fn(),
    findForUser: jest.fn(),
    ping: jest.fn(),
    ...overrides,
  } as unknown as OrdersRepository;
}

describe('OrdersService', () => {
  it('keeps the order when the notification service is down', async () => {
    const notifications: NotificationClient = {
      orderCreated: jest.fn().mockRejectedValue(new Error('notifications unavailable')),
    };
    const service = new OrdersService(fakeRepository(), notifications);

    await expect(service.placeOrder('user-1', 'keyboard', 2)).resolves.toEqual(order);
    expect(notifications.orderCreated).toHaveBeenCalledWith('user-1', order.id);
  });

  it('does not reveal orders that belong to another user', async () => {
    const service = new OrdersService(
      fakeRepository({ findForUser: jest.fn().mockResolvedValue(null) }),
      { orderCreated: jest.fn() },
    );

    await expect(service.getOrder('user-2', order.id)).rejects.toBeInstanceOf(NotFoundError);
  });
});
