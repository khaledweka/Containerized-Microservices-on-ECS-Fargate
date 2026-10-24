import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { UnauthorizedError, ValidationError } from '@app/common';
import type { AuthService } from '../services/auth.service';
import type { UsersRepository } from '../repositories/users.repository';

export const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8).max(72),
});

declare module 'express-session' {
  interface SessionData {
    userId?: string;
  }
}

function parseCredentials(body: unknown) {
  const result = credentialsSchema.safeParse(body);
  if (!result.success) {
    throw new ValidationError(result.error.issues[0]?.message ?? 'Invalid credentials');
  }
  return result.data;
}

export function authRouter(service: AuthService, users: UsersRepository): Router {
  const router = Router();

  router.post('/register', async (req: Request, res: Response) => {
    const { email, password } = parseCredentials(req.body);
    const user = await service.register(email, password);
    req.session.userId = user.id;
    res.status(201).json({ user });
  });

  router.post('/login', async (req: Request, res: Response) => {
    const { email, password } = parseCredentials(req.body);
    const user = await service.authenticate(email, password);
    await regenerate(req);
    req.session.userId = user.id;
    res.json({ user });
  });

  router.post('/logout', async (req: Request, res: Response) => {
    await new Promise<void>((resolve, reject) => {
      req.session.destroy((err) => (err ? reject(err) : resolve()));
    });
    res.status(204).end();
  });

  router.get('/me', async (req: Request, res: Response) => {
    const user = await currentUser(req, users);
    res.json({ user });
  });

  return router;
}

/** Internal endpoint for peer services. Callers forward the browser's session cookie. */
export function internalRouter(users: UsersRepository): Router {
  const router = Router();

  router.get('/validate', async (req: Request, res: Response) => {
    const user = await currentUser(req, users);
    res.json({ user });
  });

  return router;
}

async function currentUser(req: Request, users: UsersRepository) {
  const userId = req.session.userId;
  if (!userId) {
    throw new UnauthorizedError();
  }
  const user = await users.findById(userId);
  if (!user) {
    throw new UnauthorizedError();
  }
  return user;
}

/** Rotates the session ID on login to prevent session fixation. */
function regenerate(req: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => (err ? reject(err) : resolve()));
  });
}
