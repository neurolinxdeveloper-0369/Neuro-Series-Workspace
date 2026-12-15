import { randomInt, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import nodemailer from 'nodemailer';
import type { PoolClient } from 'pg';
import { db } from '../../config/database.js';
import { ENV } from '../../config/env.js';
import { openwaService } from './openwa.service.js';
import { AuthError, authUnavailable, boundedRetryAfter, normalizeEmail, normalizeFullName, normalizeOtp, normalizePhone } from './auth-errors.js';

function googleClientFor(signal: AbortSignal) {
  const client = new OAuth2Client({ clientId: ENV.GOOGLE_WEB_CLIENT_ID });
  const transport = client.transporter;
  const request = transport.request.bind(transport);
  // Google methods supply RETRY_CONFIG per request, overriding transporter defaults.
  // Apply this sign-in's cancellation and no-retry policy after those options.
  transport.request = <T>(options: Parameters<typeof transport.request>[0]) => request<T>({
    ...options, signal, timeout: 10000, retry: false, retryConfig: { retry: 0 },
  });
  return client;
}

function googleFailure(error: unknown, signal: AbortSignal): AuthError {
  if (error instanceof AuthError) {
    if (error.status === 429) return new AuthError('Google sign-in is busy. Please wait and try again.', 429, error.retryAfterSeconds, 'AUTH_RATE_LIMITED');
    if (error.status >= 500) return new AuthError('Google sign-in is temporarily unavailable. Try again later or choose another sign-in method.', 503, undefined, 'GOOGLE_UNAVAILABLE');
    return new AuthError('Google sign-in could not be verified. Start Google sign-in again.', 400, undefined, 'GOOGLE_VERIFICATION_FAILED');
  }
  const issue = error as { response?: { status?: number; headers?: Record<string, string> }; code?: string; name?: string } | null;
  if (issue?.response?.status === 429) return new AuthError('Google sign-in is busy. Please wait and try again.', 429, boundedRetryAfter(issue.response.headers?.['retry-after'] ?? null), 'AUTH_RATE_LIMITED');
  if (signal.aborted || issue?.name === 'AbortError' || issue?.name === 'TimeoutError' || (issue?.response?.status ?? 0) >= 500 ||
    ['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(issue?.code ?? '')) return new AuthError('Google sign-in is temporarily unavailable. Try again later or choose another sign-in method.', 503, undefined, 'GOOGLE_UNAVAILABLE');
  return new AuthError('Google sign-in could not be verified. Start Google sign-in again.', 400, undefined, 'GOOGLE_VERIFICATION_FAILED');
}

function googleEmailIdentity(value: unknown, verified: unknown, hostedDomain: unknown) {
  const provided = value === undefined || value === null ? null : normalizeEmail(value);
  const email = verified === true ? provided : null;
  const authoritative = email !== null && (email.endsWith('@gmail.com') || typeof hostedDomain === 'string' && hostedDomain.trim().length > 0);
  return { email, needsEmailVerification: email !== null && !authoritative };
}
type OtpTable = 'email_otps' | 'phone_otps';
type OtpColumn = 'email' | 'phone_number';

async function authTransaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect().catch(error => { throw authUnavailable(error); });
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout='3s'");
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw authUnavailable(error);
  } finally { client.release(); }
}

function emailHtml(otp: string) { return `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 28px; background-color: #f8fafc; border-radius: 20px; border: 1px solid #e2e8f0;">
              <div style="text-align: center; margin-bottom: 24px;">
                <h1 style="color: #0284c7; font-size: 26px; font-weight: 800; margin: 0; letter-spacing: -0.5px;">Neuro Series</h1>
                <p style="color: #64748b; font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 1.5px; margin-top: 4px;">Smart Home Automation</p>
              </div>
              <div style="background-color: #ffffff; padding: 32px 24px; border-radius: 16px; box-shadow: 0 4px 12px rgba(15, 23, 42, 0.05); text-align: center; border: 1px solid #f1f5f9;">
                <h2 style="color: #0f172a; font-size: 18px; font-weight: 700; margin: 0 0 8px;">Sign in verification</h2>
                <p style="color: #475569; font-size: 14px; margin: 0 0 24px; line-height: 1.5;">Enter the following 6-digit verification code to sign in to your Neuro Series account:</p>
                <div style="display: inline-block; font-size: 34px; font-weight: 800; letter-spacing: 8px; color: #0284c7; background: #f0f9ff; padding: 14px 28px; border-radius: 12px; border: 2px dashed #38bdf8;">
                  ${otp}
                </div>
                <p style="color: #94a3b8; font-size: 12px; margin-top: 24px; margin-bottom: 0;">This code is valid for 10 minutes. Do not share this code with anyone.</p>
              </div>
              <p style="text-align: center; color: #94a3b8; font-size: 11px; margin-top: 20px;">&copy; 2026 Neuro Series. All rights reserved.</p>
            </div>
          `; }

export class AuthService {
  private async storeOtp(table: OtpTable, column: OtpColumn, identity: string, otp: string, minutes: number): Promise<string> {
    return authTransaction(async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [table + ':' + identity]);
      const recent = await client.query(`SELECT LEAST(3600,GREATEST(1,CEIL(EXTRACT(EPOCH FROM
          (GREATEST(created_at+INTERVAL '60 seconds',COALESCE(retry_after,created_at))-clock_timestamp())))))::int AS retry
        FROM ${table} WHERE ${column}=$1 AND GREATEST(created_at+INTERVAL '60 seconds',COALESCE(retry_after,created_at))>clock_timestamp()
        ORDER BY GREATEST(created_at+INTERVAL '60 seconds',COALESCE(retry_after,created_at)) DESC LIMIT 1`, [identity]);
      if (recent.rowCount) throw new AuthError('Please wait before requesting another code.', 429, recent.rows[0].retry);
      const row = await client.query(`INSERT INTO ${table}(${column},otp,expires_at,delivered,created_at)
        VALUES($1,$2,clock_timestamp()+$3*INTERVAL '1 minute',false,clock_timestamp()) RETURNING id`, [identity, otp, minutes]);
      return row.rows[0].id;
    });
  }

  private async activateOtp(table: OtpTable, column: OtpColumn, identity: string, id: string, minutes: number) {
    await authTransaction(async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [table + ':' + identity]);
      const pending = await client.query(`SELECT id,created_at FROM ${table} WHERE id=$1 AND ${column}=$2 AND delivered=false AND verified=false FOR UPDATE`, [id, identity]);
      if (!pending.rowCount) throw new AuthError('Code delivery could not be confirmed. Request another code when the timer ends.', 503);
      const newer = await client.query(`SELECT 1 FROM ${table} WHERE ${column}=$1 AND delivered=true AND created_at>$2 LIMIT 1`, [identity, pending.rows[0].created_at]);
      if (newer.rowCount) throw new AuthError('A newer code was sent. Use the latest code.', 503);
      await client.query(`UPDATE ${table} SET verified=true WHERE ${column}=$1 AND id<>$2 AND verified=false AND delivered=true`, [identity, id]);
      await client.query(`UPDATE ${table} SET delivered=true,expires_at=clock_timestamp()+$2*INTERVAL '1 minute' WHERE id=$1`, [id, minutes]);
    });
  }

  private async failOtp(table: OtpTable, id: string, failure: unknown): Promise<never> {
    const error = authUnavailable(failure, 'Code delivery could not be confirmed. Try again later.');
    const limited = error.status === 429;
    const retry = limited ? Math.max(60, boundedRetryAfter(String(error.retryAfterSeconds || 60))) : 60;
    await db.query(`UPDATE ${table} SET verified=true,retry_after=CASE WHEN $2::int IS NULL THEN NULL ELSE clock_timestamp()+$2*INTERVAL '1 second' END
      WHERE id=$1 AND delivered=false`, [id, retry]).catch(error => { throw authUnavailable(error); });
    throw new AuthError(limited ? 'Please wait before requesting another code.' : 'Code delivery could not be confirmed. Wait for the resend timer, then try again or choose another sign-in method.', limited ? 429 : 503, retry, limited ? 'AUTH_RATE_LIMITED' : 'AUTH_DELIVERY_UNAVAILABLE');
  }

  private async profileSession(client: PoolClient, userId: string) {
    const profile = await client.query('SELECT * FROM users WHERE id=$1', [userId]);
    const user = profile.rows[0];
    if (!user) throw new AuthError('Sign-in is temporarily unavailable. Please try again.', 503);
    const token = this.generateToken(user.id, user.email, user.phone_number);
    return { user, token };
  }

  // Ensure users, auth_identities, email_otps, and phone_otps tables exist
  public async ensureTablesExist() {
    try {
      await db.query(`
        CREATE TABLE IF NOT EXISTS users (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          full_name VARCHAR(255) NOT NULL,
          email VARCHAR(255) UNIQUE,
          phone_number VARCHAR(50) UNIQUE,
          avatar_url TEXT,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS auth_identities (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID REFERENCES users(id) ON DELETE CASCADE,
          provider VARCHAR(50) NOT NULL,
          provider_key VARCHAR(255) NOT NULL,
          last_login TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(provider, provider_key)
        );

        CREATE TABLE IF NOT EXISTS email_otps (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          email VARCHAR(255) NOT NULL,
          otp VARCHAR(10) NOT NULL,
          expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
          verified BOOLEAN DEFAULT FALSE,
          attempts INT DEFAULT 0,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_email_otps_email ON email_otps(email);

        CREATE TABLE IF NOT EXISTS phone_otps (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          phone_number VARCHAR(50) NOT NULL,
          otp VARCHAR(10) NOT NULL,
          expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
          verified BOOLEAN DEFAULT FALSE,
          attempts INT DEFAULT 0,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_phone_otps_phone ON phone_otps(phone_number);
        ALTER TABLE email_otps ADD COLUMN IF NOT EXISTS delivered BOOLEAN NOT NULL DEFAULT TRUE;
        ALTER TABLE email_otps ADD COLUMN IF NOT EXISTS retry_after TIMESTAMPTZ;
        ALTER TABLE phone_otps ADD COLUMN IF NOT EXISTS delivered BOOLEAN NOT NULL DEFAULT TRUE;
        ALTER TABLE phone_otps ADD COLUMN IF NOT EXISTS retry_after TIMESTAMPTZ;
      `);
      const { initializeGoogleNativeHandoffs } = await import('./google-native.service.js');
      await initializeGoogleNativeHandoffs();
      const { initializeSessionRevocations } = await import('./session.service.js');
      await initializeSessionRevocations();
      console.log('✅ Users, Auth Identities, Email OTP, and Phone OTP tables verified in PostgreSQL');
    } catch (err) {
      console.error('❌ Failed to ensure auth tables exist:', err);
      throw err;
    }
  }
  // Sign JWT token for user
  public generateToken(userId: string, email?: string, phoneNumber?: string): string {
    return jwt.sign(
      { id: userId, email, phone_number: phoneNumber },
      ENV.JWT_SECRET,
      { expiresIn: '30d', audience: 'neuro-series-verified-session', jwtid: randomUUID() }
    );
  }
  public async sendEmailOtp(rawEmail: unknown) {
    const email = normalizeEmail(rawEmail);
    const otp = randomInt(100000, 1000000).toString();
    const id = await this.storeOtp('email_otps', 'email', email, otp, 10);
    let transport: ReturnType<typeof nodemailer.createTransport> | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const pass = ENV.SMTP_PASS.trim().replace(/\s+/g, '');
      if (!ENV.SMTP_USER || !pass) throw new AuthError('Email delivery is unavailable. Try again later.', 503);
      transport = nodemailer.createTransport({
        ...(ENV.SMTP_HOST.includes('gmail.com') ? { service: 'gmail' } : {host: ENV.SMTP_HOST, port: ENV.SMTP_PORT, secure: ENV.SMTP_PORT === 465}),
        auth: { user: ENV.SMTP_USER, pass },
        connectionTimeout: 4000, greetingTimeout: 4000, socketTimeout: 8000,
      });
      const info = await Promise.race([
        transport.sendMail({ from: ENV.SMTP_FROM, to: email, subject: `${otp} is your Neuro Series verification code`, html: emailHtml(otp) }),
        new Promise<never>((_resolve, reject) => { timeout = setTimeout(() => reject(new AuthError('Email delivery could not be confirmed. Try again later.', 503)), 10000); }),
      ]);
      if (!Array.isArray(info.accepted) || !info.accepted.some((address: string | { address: string }) => (typeof address === 'string' ? address : address.address)?.toLowerCase() === email) || info.rejected?.length) {
        throw new AuthError('Email delivery could not be confirmed. Try again later.', 503);
      }
    } catch (error) { await this.failOtp('email_otps', id, error); }
    finally { if (timeout) clearTimeout(timeout); transport?.close(); }
    await this.activateOtp('email_otps', 'email', email, id, 10);
    return { success: true, message: 'Verification code sent to your email', email, resendAfterSeconds: 60, expiresInSeconds: 600 };
  }

  public async sendWhatsAppOtp(rawPhone: unknown) {
    const phone = normalizePhone(rawPhone);
    const otp = randomInt(100000, 1000000).toString();
    const id = await this.storeOtp('phone_otps', 'phone_number', phone, otp, 5);
    try {
      const sent = await openwaService.sendOtp(phone, otp, 5);
      if (sent.success !== true) throw new AuthError('WhatsApp delivery could not be confirmed. Try again later.', 503);
    } catch (error) { return this.failOtp('phone_otps', id, error); }
    await this.activateOtp('phone_otps', 'phone_number', phone, id, 5);
    return { success: true, delivery: 'provider_accepted' as const, message: 'WhatsApp verification code request accepted. Delivery is not confirmed.', phoneNumber: phone, resendAfterSeconds: 60, expiresInSeconds: 300 };
  }

  private async verifyOtp(table: OtpTable, column: OtpColumn, provider: 'email' | 'whatsapp', identity: string, otp: string, name?: string) {
    let failureCode = 'OTP_INVALID';
    const session = await authTransaction(async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [table + ':' + identity]);
      const match = await client.query(`SELECT id FROM ${table} WHERE ${column}=$1 AND otp=$2 AND delivered=true AND verified=false
        AND expires_at>clock_timestamp() AND attempts<5 ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [identity, otp]);
      if (!match.rowCount) {
        const latest = (await client.query(`SELECT attempts,expires_at<=clock_timestamp() AS expired FROM ${table}
          WHERE ${column}=$1 AND delivered=true AND verified=false ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [identity])).rows[0];
        if (latest?.expired) failureCode = 'OTP_EXPIRED';
        else if (latest?.attempts >= 5) failureCode = 'OTP_ATTEMPTS_EXHAUSTED';
        else {
          const attempts = await client.query(`UPDATE ${table} SET attempts=attempts+1 WHERE ${column}=$1 AND delivered=true AND verified=false AND expires_at>clock_timestamp() AND attempts<5 RETURNING attempts`, [identity]);
          if (attempts.rows.some(row => row.attempts >= 5)) failureCode = 'OTP_ATTEMPTS_EXHAUSTED';
        }
        return null;
      }
      await client.query(`UPDATE ${table} SET verified=true WHERE id=$1`, [match.rows[0].id]);
      const defaultName = name || (provider === 'email' ? identity.split('@')[0] : `User ${identity.slice(-4)}`) || 'Neuro Series User';
      const user = await client.query(`INSERT INTO users(full_name,${column}) VALUES($1,$2) ON CONFLICT(${column}) DO UPDATE SET updated_at=clock_timestamp() RETURNING id`, [defaultName, identity]);
      const userId = user.rows[0].id;
      await client.query(`INSERT INTO auth_identities(user_id,provider,provider_key,last_login) VALUES($1,$2,$3,clock_timestamp())
        ON CONFLICT(provider,provider_key) DO UPDATE SET last_login=clock_timestamp()`, [userId, provider, identity]);
      return this.profileSession(client, userId);
    });
    if (!session) throw new AuthError(failureCode === 'OTP_EXPIRED' ? 'This verification code has expired. Request a new code when the resend timer ends.'
      : failureCode === 'OTP_ATTEMPTS_EXHAUSTED' ? 'Too many incorrect codes. Request a new code when the resend timer ends.'
      : 'That verification code is not valid. Check the newest code and try again.', 400, undefined, failureCode);
    return session;
  }

  public async verifyEmailOtp(rawEmail: unknown, rawOtp: unknown, fullName?: unknown) {
    return this.verifyOtp('email_otps', 'email', 'email', normalizeEmail(rawEmail), normalizeOtp(rawOtp), normalizeFullName(fullName));
  }

  public async verifyWhatsAppOtp(rawPhone: unknown, rawOtp: unknown, fullName?: unknown) {
    return this.verifyOtp('phone_otps', 'phone_number', 'whatsapp', normalizePhone(rawPhone), normalizeOtp(rawOtp), normalizeFullName(fullName));
  }

  // Google OAuth Login / Registration
  public async handleGoogleAuth(params: { idToken?: string; accessToken?: string }) {
    const { idToken, accessToken } = params;
    if (idToken !== undefined && (typeof idToken !== 'string' || !idToken.trim() || idToken.length > 16384) ||
      accessToken !== undefined && (typeof accessToken !== 'string' || !accessToken.trim() || accessToken.length > 16384) || !idToken && !accessToken) {
      throw new AuthError('A valid Google sign-in token is required.');
    }
    const googleSignal = AbortSignal.timeout(10000);
    const googleClient = googleClientFor(googleSignal);
    const validAudiences = [
      ENV.GOOGLE_WEB_CLIENT_ID,
      ENV.GOOGLE_ANDROID_CLIENT_ID,
      ENV.GOOGLE_IOS_CLIENT_ID,
    ].filter(Boolean);

    if (!validAudiences.length) throw new AuthError('Google sign-in is unavailable. Try another sign-in method.', 503);

    let googleSub: string;
    let email: string | null = null;
    let needsEmailVerification = false;
    let fullName = 'Neuro Series User';
    let avatarUrl: string | null = null;

    if (idToken) {
      try {
        const ticket = await googleClient.verifyIdToken({
          idToken,
          audience: validAudiences,
        });
        const payload = ticket.getPayload();
        if (!payload || !payload.sub) {
          throw new Error('Invalid Google token payload');
        }
        googleSub = payload.sub;
        const identity = googleEmailIdentity(payload.email, payload.email_verified, payload.hd);
        email = identity.email;
        needsEmailVerification = identity.needsEmailVerification;
        fullName = payload.name || 'Neuro Series User';
        avatarUrl = payload.picture || null;
      } catch (err: unknown) {
        throw googleFailure(err, googleSignal);
      }
    } else if (accessToken) {
      try {
        const tokenInfo = await googleClient.getTokenInfo(accessToken);
        if (!validAudiences.includes(tokenInfo.aud)) throw new Error('Invalid Google token audience');
        const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: googleSignal,
        });
        if (!userInfoRes.ok) {
          if (userInfoRes.status === 429) throw new AuthError('Google sign-in is busy. Please try again shortly.', 429, boundedRetryAfter(userInfoRes.headers.get('Retry-After')));
          throw new AuthError('Google access token verification failed', userInfoRes.status >= 500 ? 503 : 400);
        }
        const info = await userInfoRes.json() as {
          sub: string;
          email?: string;
          email_verified?: boolean;
          hd?: string;
          name?: string;
          picture?: string;
        };
        if (!info || !info.sub) {
          throw new Error('Failed to retrieve user info from Google');
        }
        googleSub = info.sub;
        const identity = googleEmailIdentity(info.email, info.email_verified, info.hd);
        email = identity.email;
        needsEmailVerification = identity.needsEmailVerification;
        fullName = info.name || 'Neuro Series User';
        avatarUrl = info.picture || null;
      } catch (err: unknown) {
        throw googleFailure(err, googleSignal);
      }
    } else {
      throw new Error('Either idToken or accessToken is required for Google Sign-In');
    }

    if (typeof googleSub !== 'string' || !googleSub || googleSub.length > 255) throw new AuthError('Google token identity is invalid.');
    fullName = normalizeFullName(fullName) || 'Neuro Series User';

    // Check if auth identity exists
    const client = await db.connect().catch(error => { throw authUnavailable(error); });
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout='3s'");
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['google:' + googleSub]);

      const existingIdentity = await client.query(
        'SELECT user_id FROM auth_identities WHERE provider = $1 AND provider_key = $2',
        ['google', googleSub]
      );

      let userId: string;

      if (existingIdentity.rows.length > 0) {
        userId = existingIdentity.rows[0].user_id;
        // Update last login
        await client.query(
          'UPDATE auth_identities SET last_login = NOW() WHERE provider = $1 AND provider_key = $2',
          ['google', googleSub]
        );
      } else {
        // A previously linked Google sub is authoritative for its own binding.
        // A new sub cannot claim a third-party mailbox merely from email_verified.
        if (needsEmailVerification) throw new AuthError('Please sign in with an email verification code for this address.', 409);
        // Create new user in users table
        const newUserRes = await client.query(
          `INSERT INTO users (full_name, email, avatar_url)
           VALUES ($1, $2, $3)
           ON CONFLICT (email) DO UPDATE SET full_name = COALESCE(NULLIF(users.full_name,''), EXCLUDED.full_name), avatar_url = EXCLUDED.avatar_url, updated_at = NOW()
           RETURNING id, full_name, email, avatar_url`,
          [fullName, email, avatarUrl]
        );
        userId = newUserRes.rows[0].id;

        // Insert into auth_identities
        await client.query(
          `INSERT INTO auth_identities (user_id, provider, provider_key)
           VALUES ($1, $2, $3)
           ON CONFLICT (provider, provider_key) DO UPDATE SET last_login = NOW()`,
          [userId, 'google', googleSub]
        );
      }

      const session = await this.profileSession(client, userId);
      await client.query('COMMIT');
      return session;
    } catch (error) {
      await client.query('ROLLBACK');
      throw authUnavailable(error);
    } finally {
      client.release();
    }
  }

  public async updateProfile(userId: string, value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1 || !Object.hasOwn(value,'fullName')) throw new AuthError('Provide only your display name.',400);
    const name = (value as {fullName?:unknown}).fullName;
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80 || /[\u0000-\u001f\u007f-\u009f]/.test(name)) throw new AuthError('Enter a display name from 1 to 80 characters without control characters.',400);
    const result = await db.query('UPDATE users SET full_name=$2,updated_at=clock_timestamp() WHERE id=$1 RETURNING id,full_name,email,phone_number,avatar_url,created_at',[userId,name.trim()]);
    if (!result.rows.length) throw new AuthError('Account no longer exists.',404);
    return result.rows[0];
  }

  // Get current user by ID
  public async getUserById(userId: string) {
    const res = await db.query('SELECT id, full_name, email, phone_number, avatar_url, created_at FROM users WHERE id = $1', [userId]);
    return res.rows[0] || null;
  }
}

export const authService = new AuthService();
