import { Router } from 'express';
import { GoogleNativeError, googleNativeService } from './google-native.service.js';
import { AuthError } from './auth-errors.js';

export const googleNativeRouter = Router();
googleNativeRouter.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
const exactBody = (value: unknown, fields: string[]): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === fields.length && Object.keys(value).every(key => fields.includes(key));
const fail = (res: import('express').Response, error: unknown) => {
  const status = error instanceof GoogleNativeError || error instanceof AuthError ? error.status : 503;
  const retry = error instanceof AuthError && Number.isFinite(error.retryAfterSeconds) && error.retryAfterSeconds! > 0
    ? Math.min(3600, Math.max(1, Math.ceil(error.retryAfterSeconds!))) : undefined;
  if (retry) res.setHeader('Retry-After', String(retry));
  const message = error instanceof GoogleNativeError || error instanceof AuthError && status === 409 ? error.message : status === 429
    ? 'Google sign-in is busy. Please wait and try again.' : status >= 500
      ? 'Google sign-in is temporarily unavailable. Please try again.' : 'Google sign-in could not be verified. Please start again.';
  return res.status(status).json({ success: false, error: message, ...(retry ? { retryAfterSeconds: retry } : {}) });
};

googleNativeRouter.post('/exchange', async (req, res) => {
  if (!exactBody(req.body, ['accessToken', 'state'])) { res.status(400).json({ success: false, error: 'Start Google sign-in again.' }); return; }
  try { res.json({ success: true, ...await googleNativeService.exchange(req.body.accessToken, req.body.state) }); }
  catch (error) { fail(res, error); }
});
googleNativeRouter.post('/redeem', async (req, res) => {
  if (!exactBody(req.body, ['code', 'state', 'verifier'])) { res.status(400).json({ success: false, error: 'Start Google sign-in again.' }); return; }
  try { res.json({ success: true, ...await googleNativeService.redeem(req.body.code, req.body.state, req.body.verifier) }); }
  catch (error) { fail(res, error); }
});
