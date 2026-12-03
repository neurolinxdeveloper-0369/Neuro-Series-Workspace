import type { Request, Response, NextFunction } from 'express';
import { SessionError, verifyActiveSession } from './session.service.js';
export { verifySessionToken } from './session.service.js';

export interface AuthenticatedRequest extends Request {
  user?: { id: string; email?: string; phone_number?: string };
}

export function bearerToken(header: string | undefined): string | null {
  return typeof header === 'string' ? /^Bearer[ \t]+(\S+)$/i.exec(header)?.[1] ?? null : null;
}

export function sessionFailure(res: Response, error: unknown) {
  const issue = error instanceof SessionError ? error : new SessionError('Session verification is temporarily unavailable. Please try again.',503,'SESSION_UNAVAILABLE');
  return res.status(issue.status).json({success:false,error:issue.message,code:issue.code});
}

export const authenticateToken = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const token = bearerToken(req.headers.authorization);
  if (!token) return res.status(401).json({success:false,error:'Access token required',code:'SESSION_REQUIRED'});
  try { req.user = await verifyActiveSession(token); next(); }
  catch (error) { return sessionFailure(res,error); }
};
