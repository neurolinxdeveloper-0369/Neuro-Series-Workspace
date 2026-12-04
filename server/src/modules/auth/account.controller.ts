import { Router } from 'express';
import { authenticateToken, bearerToken, type AuthenticatedRequest } from './auth.middleware.js';
import { DatabaseAdminError, previewDatabaseDeletion, deleteDatabaseRecord } from '../ota/database.service.js';
import { deviceService } from '../devices/device.service.js';

export const accountRouter = Router();
accountRouter.use((_req,res,next) => { res.set('Cache-Control','no-store'); next(); });
const gateBusy = (deviceId: string) => deviceService.hasActiveGatePulse(deviceId);
accountRouter.get('/deletion-preview', authenticateToken, async (req: AuthenticatedRequest,res) => {
  try { return res.json({success:true,...await previewDatabaseDeletion('users', req.user!.id, bearerToken(req.headers.authorization)!, gateBusy)}); }
  catch (error) { return res.status(error instanceof DatabaseAdminError ? error.status : 503).json({success:false,error:error instanceof DatabaseAdminError ? error.message : 'Account deletion could not be reviewed. Try again later.'}); }
});
accountRouter.delete('/', authenticateToken, async (req: AuthenticatedRequest,res) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['confirmation','previewToken'].includes(key))) return res.status(400).json({success:false,error:'Review your account and type its complete account ID before deleting.'});
  try { return res.json(await deleteDatabaseRecord('users',req.user!.id,body.confirmation,body.previewToken,bearerToken(req.headers.authorization)!,gateBusy)); }
  catch (error) { return res.status(error instanceof DatabaseAdminError ? error.status : 503).json({success:false,error:error instanceof DatabaseAdminError ? error.message : 'Account deletion was not confirmed. Refresh your account before trying again.'}); }
});
