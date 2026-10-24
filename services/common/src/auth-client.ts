import type { Request, RequestHandler } from 'express';
import { UnauthorizedError } from './errors';
import { callService } from './http-client';

export interface AuthenticatedUser {
  id: string;
  email: string;
}

/**
 * Resolves the caller's identity by asking the auth service to validate the
 * forwarded session cookie. Keeps session storage private to the auth service.
 */
export async function fetchCurrentUser(
  authBaseUrl: string,
  cookieHeader: string | undefined,
): Promise<AuthenticatedUser> {
  if (!cookieHeader) {
    throw new UnauthorizedError();
  }
  const response = await callService<{ user?: AuthenticatedUser }>(
    `${authBaseUrl}/internal/validate`,
    {
      headers: { cookie: cookieHeader },
    },
  );
  const user = response.body?.user;
  if (response.status !== 200 || !user) {
    throw new UnauthorizedError();
  }
  return user;
}

/** Express middleware that attaches the authenticated user to `res.locals.user`. */
export function requireUser(authBaseUrl: string): RequestHandler {
  return async (req, res, next) => {
    try {
      res.locals.user = await fetchCurrentUser(authBaseUrl, cookieOf(req));
      next();
    } catch (err) {
      next(err);
    }
  };
}

function cookieOf(req: Request): string | undefined {
  return req.headers.cookie;
}
