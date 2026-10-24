import type { Pool } from 'pg';

export interface Order {
  id: string;
  userId: string;
  item: string;
  quantity: number;
  status: string;
  createdAt: string;
}

interface OrderRow {
  id: string;
  user_id: string;
  item: string;
  quantity: number;
  status: string;
  created_at: Date;
}

/** Owns all SQL for the orders schema. */
export class OrdersRepository {
  constructor(private readonly pool: Pool) {}

  async create(userId: string, item: string, quantity: number): Promise<Order> {
    const result = await this.pool.query<OrderRow>(
      `INSERT INTO orders.orders (user_id, item, quantity) VALUES ($1, $2, $3)
       RETURNING id, user_id, item, quantity, status, created_at`,
      [userId, item, quantity],
    );
    return toOrder(result.rows[0]!);
  }

  async listForUser(userId: string): Promise<Order[]> {
    const result = await this.pool.query<OrderRow>(
      `SELECT id, user_id, item, quantity, status, created_at
       FROM orders.orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`,
      [userId],
    );
    return result.rows.map(toOrder);
  }

  async findForUser(userId: string, orderId: string): Promise<Order | null> {
    const result = await this.pool.query<OrderRow>(
      `SELECT id, user_id, item, quantity, status, created_at
       FROM orders.orders WHERE id = $1 AND user_id = $2`,
      [orderId, userId],
    );
    return result.rows[0] ? toOrder(result.rows[0]) : null;
  }

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }
}

function toOrder(row: OrderRow): Order {
  return {
    id: row.id,
    userId: row.user_id,
    item: row.item,
    quantity: row.quantity,
    status: row.status,
    createdAt: row.created_at.toISOString(),
  };
}
