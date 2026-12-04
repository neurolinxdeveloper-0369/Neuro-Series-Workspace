import { Router, type Response } from 'express';
import { authService } from './auth.service.js';
import { AuthError, authUnavailable } from './auth-errors.js';
import { authenticateToken, bearerToken, sessionFailure, type AuthenticatedRequest } from './auth.middleware.js';
import { googleNativeRouter } from './google-native.controller.js';
import { revokeSession } from './session.service.js';
import { socketManager } from '../websocket/socket.server.js';
import { accountRouter } from './account.controller.js';

export const authRouter = Router();
authRouter.use('/google/native', googleNativeRouter);
authRouter.use('/me', accountRouter);

authRouter.post('/logout', async (req,res) => {
  res.setHeader('Cache-Control','no-store');
  const token=bearerToken(req.headers.authorization);
  if (!token) return res.status(401).json({success:false,error:'Access token required',code:'SESSION_REQUIRED'});
  try {
    const hash=await revokeSession(token);
    socketManager.revokeSession(hash);
    return res.json({success:true});
  } catch(error) { return sessionFailure(res,error); }
});

const failure = (res: Response, error: unknown) => {
  const issue: AuthError = authUnavailable(error);
  if (issue.retryAfterSeconds) res.setHeader('Retry-After', String(issue.retryAfterSeconds));
  const code = issue.code || (issue.status === 429 ? 'AUTH_RATE_LIMITED' : issue.status >= 500 ? 'AUTH_UNAVAILABLE' : issue.status === 409 ? 'GOOGLE_EMAIL_VERIFICATION_REQUIRED' : 'AUTH_INVALID_INPUT');
  return res.status(issue.status).json({success:false,error:issue.message,code,...(issue.retryAfterSeconds ? {retryAfterSeconds:issue.retryAfterSeconds} : {})});
};

authRouter.post('/google', async (req, res) => {
  try { return res.json({success:true,...await authService.handleGoogleAuth({idToken:req.body?.idToken,accessToken:req.body?.accessToken})}); }
  catch (error) { return failure(res,error); }
});

authRouter.post('/send-otp', async (req,res) => {
  try { return res.json(await authService.sendEmailOtp(req.body?.email)); }
  catch (error) { return failure(res,error); }
});

authRouter.post('/verify-otp', async (req,res) => {
  try { return res.json({success:true,...await authService.verifyEmailOtp(req.body?.email,req.body?.otp,req.body?.fullName)}); }
  catch (error) { return failure(res,error); }
});

authRouter.post(['/whatsapp/send-otp','/send-whatsapp-otp','/whatsapp-otp'], async (req,res) => {
  try { return res.json(await authService.sendWhatsAppOtp(req.body?.phoneNumber ?? req.body?.phone)); }
  catch (error) { return failure(res,error); }
});

authRouter.post(['/whatsapp/verify-otp','/verify-whatsapp-otp','/phone'], async (req,res) => {
  try { return res.json({success:true,...await authService.verifyWhatsAppOtp(req.body?.phoneNumber ?? req.body?.phone,req.body?.otp,req.body?.fullName)}); }
  catch (error) { return failure(res,error); }
});

authRouter.get('/me', authenticateToken, async (req:AuthenticatedRequest,res:Response) => {
  try {
    if (!req.user?.id) return res.status(401).json({success:false,error:'Unauthorized'});
    const user = await authService.getUserById(req.user.id);
    if (!user) return res.status(404).json({success:false,error:'User not found'});
    return res.json({success:true,user});
  } catch (error) { return failure(res,error); }
});

authRouter.patch('/me', authenticateToken, async (req:AuthenticatedRequest,res) => {
  res.set('Cache-Control','no-store');
  try { return res.json({success:true,user:await authService.updateProfile(req.user!.id,req.body)}); }
  catch (error) { return failure(res,error); }
});
