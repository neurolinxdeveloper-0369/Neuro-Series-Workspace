import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import nodemailer from 'nodemailer';
import { OAuth2Client } from 'google-auth-library';

test('OTP delivery, cooldowns, validation and verification remain atomic with mocked providers', { skip: !process.env.NEURO_TEST_DATABASE_URL }, async context => {
  process.env.DATABASE_URL = process.env.NEURO_TEST_DATABASE_URL;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.SMTP_USER = 'fixture@example.test'; process.env.SMTP_PASS = 'fixture-only'; process.env.SMTP_HOST = 'smtp.invalid';
  process.env.OPENWA_API_KEY = 'fixture-only'; process.env.OPENWA_BASE_URL = 'https://gateway.invalid/api'; process.env.OPENWA_SESSION_ID = 'fixture-session';
  process.env.GOOGLE_WEB_CLIENT_ID = 'fixture-google-client';
  const { db } = await import('../dist/config/database.js');
  const { authService } = await import('../dist/modules/auth/auth.service.js');
  const { authRouter } = await import('../dist/modules/auth/auth.controller.js');
  const { openwaService } = await import('../dist/modules/auth/openwa.service.js');
  const { AuthError, boundedRetryAfter } = await import('../dist/modules/auth/auth-errors.js');
  await authService.ensureTablesExist();
  const app = express(); app.use(express.json()); app.use('/auth', authRouter);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/auth';
  const fetchOriginal = globalThis.fetch;
  const transportOriginal = nodemailer.createTransport;
  const whatsappOriginal = openwaService.sendOtp;
  const googleOriginal = OAuth2Client.prototype.verifyIdToken;
  const googleInfoOriginal = OAuth2Client.prototype.getTokenInfo;
  const suffix = randomBytes(7).toString('hex');
  const emails = []; const phones = []; const googleIds = [];
  const email = label => { const value = label + '-' + suffix + '@example.test'; emails.push(value); return value; };
  const request = (path, body) => fetchOriginal(base + path, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  let mailCalls = 0; let closed = 0; let mailHandler;
  nodemailer.createTransport = options => {
    assert.equal(options.host, 'smtp.invalid'); assert.ok(options.connectionTimeout <= 4000); assert.ok(options.greetingTimeout <= 4000); assert.ok(options.socketTimeout <= 8000);
    assert.notEqual(options.tls?.rejectUnauthorized, false);
    return {sendMail: async message => { mailCalls++; return mailHandler(message); },close:()=>{closed++;}};
  };
  globalThis.fetch = async () => { throw new Error('Unexpected upstream request: providers must be mocked'); };
  openwaService.sendOtp = async () => { throw new Error('Unexpected WhatsApp request'); };
  try {
    await context.test('malformed identities, codes and names are400 before any provider call', async () => {
      const address = email('validation');
      for (const value of [null, 42, [], {}, 'bad', 'a,b@example.test', 'abc\n@example.test', 'a'.repeat(256)+'@example.test']) assert.equal((await request('/send-otp',{email:value})).status,400);
      for (const value of [123456,'12345','1234567','12a456',{},null]) assert.equal((await request('/verify-otp',{email:address,otp:value})).status,400);
      for (const value of [{},null,'x'.repeat(256)]) assert.equal((await request('/verify-otp',{email:address,otp:'123456',fullName:value})).status,400);
      for (const value of [1234567890,'letters9876543210','9'.repeat(16),'+0 1234567890']) assert.equal((await request('/whatsapp/send-otp',{phoneNumber:value})).status,400);
      assert.equal(mailCalls,0);
    });

    await context.test('pending code cannot verify; concurrent resend is429; provider success activates it', async () => {
      const address = email('pending'); let code; let accept; let entered;
      const ready = new Promise(resolve=>{entered=resolve;});
      mailHandler = message => {code=/^\d{6}/.exec(message.subject)[0];entered();return new Promise(resolve=>{accept=()=>resolve({accepted:[address],rejected:[]});});};
      const sending = authService.sendEmailOtp(address); await ready;
      await assert.rejects(authService.verifyEmailOtp(address,code),error=>error.status===400);
      const pending = (await db.query('SELECT delivered,verified,attempts FROM email_otps WHERE email=$1',[address])).rows[0];
      assert.deepEqual(pending,{delivered:false,verified:false,attempts:0});
      const blocked = await request('/send-otp',{email:address}); const body=await blocked.json();
      assert.equal(blocked.status,429); assert.ok(body.retryAfterSeconds>0 && body.retryAfterSeconds<=60); assert.equal(Number(blocked.headers.get('Retry-After')),body.retryAfterSeconds);
      accept(); const sent=await sending; assert.equal(sent.expiresInSeconds,600); assert.equal(sent.resendAfterSeconds,60);
      const claims=await Promise.allSettled([authService.verifyEmailOtp(address,code),authService.verifyEmailOtp(address,code)]);
      assert.equal(claims.filter(result=>result.status==='fulfilled').length,1);
    });

    await context.test('failed resend retains its throttle record and preserves the previous valid code', async () => {
      const address=email('failed-resend');
      await db.query("INSERT INTO email_otps(email,otp,expires_at,created_at) VALUES($1,'654321',clock_timestamp()+INTERVAL '10 minutes',clock_timestamp()-INTERVAL '2 minutes')",[address]);
      mailHandler=async()=>{throw new Error('fixture provider failure with private details');};
      const response=await request('/send-otp',{email:address}); assert.equal(response.status,503); assert.equal(JSON.stringify(await response.json()).includes('private details'),false);
      const rows=(await db.query('SELECT delivered,verified FROM email_otps WHERE email=$1 ORDER BY created_at',[address])).rows;
      assert.deepEqual(rows,[{delivered:true,verified:false},{delivered:false,verified:true}]);
      assert.equal((await request('/send-otp',{email:address})).status,429);
      assert.ok((await authService.verifyEmailOtp(address,'654321')).token);
    });

    await context.test('accepted resend retires old code and profile failure rolls consumption back', async () => {
      const address=email('accepted-resend'); let code;
      await db.query("INSERT INTO email_otps(email,otp,expires_at,created_at) VALUES($1,'012345',clock_timestamp()+INTERVAL '10 minutes',clock_timestamp()-INTERVAL '2 minutes')",[address]);
      mailHandler=async message=>{code=/^\d{6}/.exec(message.subject)[0];return{accepted:[address],rejected:[]};};
      await authService.sendEmailOtp(address);
      await assert.rejects(authService.verifyEmailOtp(address,'012345'),error=>error.status===400);
      const original=authService.profileSession; authService.profileSession=async()=>{throw new Error('fixture profile query failure');};
      try {await assert.rejects(authService.verifyEmailOtp(address,code),error=>error.status===503);} finally {authService.profileSession=original;}
      assert.equal((await db.query('SELECT verified FROM email_otps WHERE email=$1 AND otp=$2',[address,code])).rows[0].verified,false);
      assert.equal((await db.query('SELECT 1 FROM users WHERE email=$1',[address])).rowCount,0);
      assert.ok((await authService.verifyEmailOtp(address,code)).token);
    });

    await context.test('five failed attempts stay exhausted and expiry is checked after identity lock wait', async () => {
      const address=email('attempts');
      await db.query("INSERT INTO email_otps(email,otp,expires_at) VALUES($1,'102938',clock_timestamp()+INTERVAL '10 minutes')",[address]);
      for(let index=0;index<5;index++) await assert.rejects(authService.verifyEmailOtp(address,'493821'),error=>error.status===400);
      await assert.rejects(authService.verifyEmailOtp(address,'102938'),error=>error.status===400);
      assert.equal((await db.query('SELECT attempts FROM email_otps WHERE email=$1',[address])).rows[0].attempts,5);
      const expiring=email('expiring'); const holder=await db.connect();
      try {
        await holder.query('BEGIN'); await holder.query('SELECT pg_advisory_xact_lock(hashtext($1))',['email_otps:'+expiring]);
        await holder.query("INSERT INTO email_otps(email,otp,expires_at) VALUES($1,'192837',clock_timestamp()+INTERVAL '10 minutes')",[expiring]);
        const verification=authService.verifyEmailOtp(expiring,'192837'); const rejection=assert.rejects(verification,error=>error.status===400);
        for(let index=0;index<100;index++) { if((await db.query("SELECT 1 FROM pg_stat_activity WHERE wait_event='advisory' AND pid<>pg_backend_pid() AND query LIKE '%pg_advisory_xact_lock%'" )).rowCount) break; await new Promise(resolve=>setTimeout(resolve,5)); }
        await holder.query("UPDATE email_otps SET expires_at=clock_timestamp()+INTERVAL '100 milliseconds' WHERE email=$1",[expiring]);
        await new Promise(resolve=>setTimeout(resolve,150)); await holder.query('COMMIT'); await rejection;
      } finally {await holder.query('ROLLBACK');holder.release();}
    });

    await context.test('provider429 is persisted and returned with bounded Retry-After', async () => {
      const phone='9198'+String(BigInt('0x'+suffix)%100000000n).padStart(8,'0'); phones.push(phone); let calls=0;
      openwaService.sendOtp=async()=>{calls++;throw new AuthError('WhatsApp delivery is busy.',429,120);};
      const response=await request('/whatsapp/send-otp',{phoneNumber:phone}); const body=await response.json();
      assert.equal(response.status,429); assert.equal(body.retryAfterSeconds,120); assert.equal(response.headers.get('Retry-After'),'120');
      const retry=await request('/whatsapp/send-otp',{phoneNumber:phone});assert.equal(retry.status,429);assert.equal(calls,1);
      assert.equal((await db.query('SELECT delivered,verified FROM phone_otps WHERE phone_number=$1',[phone])).rows[0].delivered,false);
      assert.equal(boundedRetryAfter('999999999999'),3600); assert.equal(boundedRetryAfter('-1'),60);
    });

    await context.test('WhatsApp accepts explicit provider ACK without ID and verifies normalized Indian number once', async () => {
      const local='97'+String(BigInt('0x'+suffix)%100000000n).padStart(8,'0');const phone='91'+local;phones.push(phone);let code;
      openwaService.sendOtp=async(destination,otp,validity)=>{assert.equal(destination,phone);assert.equal(validity,5);code=otp;return{success:true};};
      const sent=await authService.sendWhatsAppOtp('0'+local);assert.equal(sent.phoneNumber,phone);assert.equal(sent.expiresInSeconds,300);assert.equal(sent.resendAfterSeconds,60);
      const claims=await Promise.allSettled([authService.verifyWhatsAppOtp(local,code),authService.verifyWhatsAppOtp('+'+phone,code)]);
      assert.equal(claims.filter(result=>result.status==='fulfilled').length,1);assert.equal(claims.find(result=>result.status==='fulfilled').value.user.phone_number,phone);
    });

    await context.test('email and WhatsApp HTTP failures distinguish invalid, expired and exhausted codes without echoing codes', async () => {
      const phone='9194'+String(BigInt('0x'+suffix)%100000000n).padStart(8,'0');phones.push(phone);
      for (const target of [
        {table:'email_otps',column:'email',identity:email('classified-code'),path:'/verify-otp',field:'email'},
        {table:'phone_otps',column:'phone_number',identity:phone,path:'/whatsapp/verify-otp',field:'phoneNumber'},
      ]) {
        await db.query(`INSERT INTO ${target.table}(${target.column},otp,expires_at) VALUES($1,'345678',clock_timestamp()+INTERVAL '5 minutes')`,[target.identity]);
        for (const kind of ['invalid','expired','exhausted']) {
          if (kind==='expired') await db.query(`UPDATE ${target.table} SET expires_at=clock_timestamp()-INTERVAL '1 second' WHERE ${target.column}=$1`,[target.identity]);
          if (kind==='exhausted') await db.query(`UPDATE ${target.table} SET expires_at=clock_timestamp()+INTERVAL '5 minutes',attempts=5 WHERE ${target.column}=$1`,[target.identity]);
          const response=await request(target.path,{[target.field]:target.identity,otp:kind==='invalid'?'112233':'345678'}),body=await response.json();
          assert.equal(response.status,400);assert.equal(body.code,kind==='invalid'?'OTP_INVALID':kind==='expired'?'OTP_EXPIRED':'OTP_ATTEMPTS_EXHAUSTED');
          assert.equal(JSON.stringify(body).includes('345678'),false);assert.equal(JSON.stringify(body).includes('112233'),false);
          assert.match(body.error,kind==='invalid'?/newest code/:kind==='expired'?/expired.*new code/:/Too many.*new code/);
        }
        assert.equal((await db.query(`SELECT attempts FROM ${target.table} WHERE ${target.column}=$1`,[target.identity])).rows[0].attempts,5);
      }
    });

    await context.test('delivery outages have safe503 guidance and retry hints; public WhatsApp ACK hides provider IDs', async () => {
      const phone='9193'+String(BigInt('0x'+suffix)%100000000n).padStart(8,'0');phones.push(phone);
      const secret='private-provider-credential-and-code-123456';
      mailHandler=async()=>{throw new AuthError(secret,503);};openwaService.sendOtp=async()=>{throw new AuthError(secret,503);};
      for (const [path,body] of [['/send-otp',{email:email('classified-delivery')}],['/whatsapp/send-otp',{phoneNumber:phone}]]) {
        const response=await request(path,body),result=await response.json();
        assert.equal(response.status,503);assert.equal(result.code,'AUTH_DELIVERY_UNAVAILABLE');assert.equal(result.retryAfterSeconds,60);assert.equal(response.headers.get('Retry-After'),'60');
        assert.match(result.error,/resend timer/);assert.equal(JSON.stringify(result).includes(secret),false);
      }
      const other='9192'+String(BigInt('0x'+suffix)%100000000n).padStart(8,'0');phones.push(other);
      let acceptedOtp;
      openwaService.sendOtp=async(_phone,otp)=>{acceptedOtp=otp;return{success:true,messageId:secret};};
      const accepted=await request('/whatsapp/send-otp',{phoneNumber:other}),body=await accepted.json();
      assert.equal(accepted.status,200);assert.equal(body.success,true);assert.equal(body.delivery,'provider_accepted');assert.match(body.message,/request accepted.*Delivery is not confirmed/);assert.equal(Object.hasOwn(body,'messageId'),false);assert.equal(JSON.stringify(body).includes(secret),false);assert.equal(JSON.stringify(body).includes(acceptedOtp),false);
    });

    await context.test('a disconnected WhatsApp session cannot POST a message or activate an OTP', async () => {
      const phone='9191'+String(BigInt('0x'+suffix)%100000000n).padStart(8,'0');phones.push(phone);let posts=0;
      openwaService.sendOtp=whatsappOriginal;
      globalThis.fetch=async(url,options)=>{
        assert.ok(options.signal);
        if(String(url)==='https://gateway.invalid/api/sessions')return new Response(JSON.stringify([{id:'fixture-session',name:'fixture-session',status:'disconnected'}]),{status:200});
        posts++;throw new Error('A disconnected session must not send');
      };
      try {
        const response=await request('/whatsapp/send-otp',{phoneNumber:phone}),body=await response.json();
        assert.equal(response.status,503);assert.equal(body.code,'AUTH_DELIVERY_UNAVAILABLE');assert.equal(body.success,false);assert.equal(posts,0);
        const row=(await db.query('SELECT delivered,verified,otp FROM phone_otps WHERE phone_number=$1',[phone])).rows[0];
        assert.equal(row.delivered,false);assert.equal(row.verified,true);assert.equal(JSON.stringify(body).includes(row.otp),false);
      } finally {globalThis.fetch=async()=>{throw new Error('Unexpected upstream request');};openwaService.sendOtp=async()=>{throw new Error('Unexpected WhatsApp request');};}
    });

    await context.test('Google HTTP invalid credential, upstream429 and outage retain distinct safe guidance', async () => {
      for (const [providerStatus,status,code] of [[401,400,'GOOGLE_VERIFICATION_FAILED'],[429,429,'AUTH_RATE_LIMITED'],[503,503,'GOOGLE_UNAVAILABLE']]) {
        OAuth2Client.prototype.verifyIdToken=async()=>{throw Object.assign(new Error('private-provider-token-123456'),{response:{status:providerStatus,headers:{'retry-after':'90'}}});};
        const response=await request('/google',{idToken:'fixture-google-token'}),body=await response.json();
        assert.equal(response.status,status);assert.equal(body.code,code);assert.equal(JSON.stringify(body).includes('private-provider-token'),false);
        assert.match(body.error,status===400?/Start Google sign-in again/:status===429?/wait/:/temporarily unavailable/);
        if(status===429)assert.equal(response.headers.get('Retry-After'),'90');
      }
    });

    await context.test('OpenWA requires positive ACK and one abort budget; 429 is never retried', async () => {
      let payload={messageId:'fixture-message'}; let status=200; let calls=0;
      globalThis.fetch=async(url,options)=>{assert.ok(String(url).startsWith('https://gateway.invalid/api/'));assert.ok(options.signal);if(String(url).endsWith('/sessions'))return new Response(JSON.stringify([{id:'fixture-session',name:'fixture-session',status:'ready'}]),{status:200});calls++;return new Response(JSON.stringify(payload),{status,headers:{'Retry-After':'90'}});};
      assert.equal((await openwaService.sendTextMessage('919876543210','fixture',undefined,'fixture-session')).success,true);
      payload={success:true};assert.equal((await openwaService.sendTextMessage('919876543210','fixture',undefined,'fixture-session')).success,true);
      for(const invalid of [{},{success:false,messageId:'id'},{error:'rejected',messageId:'id'},{statusCode:500,messageId:'id'}]) {payload=invalid;await assert.rejects(openwaService.sendTextMessage('919876543210','fixture',undefined,'fixture-session'),error=>error.status===503);}
      status=429;payload={};const before=calls;
      await assert.rejects(openwaService.sendTextMessage('919876543210','fixture',undefined,'fixture-session'),error=>error.status===429&&error.retryAfterSeconds===90);assert.equal(calls,before+1);
      const original=AbortSignal.timeout;const controller=new AbortController();let entered;
      const ready=new Promise(resolve=>{entered=resolve;});
      AbortSignal.timeout=milliseconds=>{assert.equal(milliseconds,10000);return controller.signal;};
      globalThis.fetch=async(_url,options)=>new Promise((_resolve,reject)=>{options.signal.addEventListener('abort',()=>reject(new Error('fixture timeout')),{once:true});entered();});
      try {const sending=openwaService.sendTextMessage('919876543210','fixture',undefined,'fixture-session');await ready;controller.abort();await assert.rejects(sending,error=>error.status===503);}finally{AbortSignal.timeout=original;}
      globalThis.fetch=async()=>{throw new Error('Unexpected upstream request');};
    });

    await context.test('SMTP total timeout closes transport and leaves code inactive', async()=>{
      const address=email('smtp-timeout');let entered;const ready=new Promise(resolve=>{entered=resolve;});mailHandler=()=>{entered();return new Promise(()=>{});};
      const timeoutOriginal=globalThis.setTimeout;let expire;
      globalThis.setTimeout=(callback,delay,...args)=>{if(delay===10000){expire=()=>callback(...args);return timeoutOriginal(()=>{},60000);}return timeoutOriginal(callback,delay,...args);};
      try {const sending=authService.sendEmailOtp(address);await ready;assert.equal(typeof expire,'function');expire();await assert.rejects(sending,error=>error.status===503);}finally{globalThis.setTimeout=timeoutOriginal;}
      assert.deepEqual((await db.query('SELECT delivered,verified FROM email_otps WHERE email=$1',[address])).rows[0],{delivered:false,verified:true});assert.ok(closed>0);
    });

    await context.test('parallel Google identity creation without email returns one account', async()=>{
      const subject='fixture-google-'+suffix;googleIds.push(subject);
      OAuth2Client.prototype.verifyIdToken=async()=>({getPayload:()=>({sub:subject,name:'Fixture Google User',email_verified:false})});
      const sessions=await Promise.all([authService.handleGoogleAuth({idToken:'fixture-token'}),authService.handleGoogleAuth({idToken:'fixture-token'})]);
      assert.equal(sessions[0].user.id,sessions[1].user.id);
      assert.equal((await db.query("SELECT 1 FROM auth_identities WHERE provider='google' AND provider_key=$1",[subject])).rowCount,1);
    });

    await context.test('Google email linking requires authority for new identities and preserves existing bindings', async()=>{
      const instruction='Please sign in with an email verification code for this address.';
      let profile;let infoCalls=0;
      OAuth2Client.prototype.verifyIdToken=async options=>{assert.ok(options.audience.includes('fixture-google-client'));return{getPayload:()=>profile};};
      OAuth2Client.prototype.getTokenInfo=async()=>({aud:'fixture-google-client',scopes:['openid','profile','email']});
      globalThis.fetch=async(url,options)=>{assert.equal(url,'https://www.googleapis.com/oauth2/v3/userinfo');assert.equal(options.headers.Authorization,'Bearer fixture-access');infoCalls++;return new Response(JSON.stringify(profile),{status:200});};
      const subject=label=>{const id='fixture-link-'+label+'-'+suffix;googleIds.push(id);return id;};
      for(const path of ['id','access']) {
        const invoke=()=>authService.handleGoogleAuth(path==='id'?{idToken:'fixture-id'}:{accessToken:'fixture-access'});
        const body=()=>path==='id'?{idToken:'fixture-id'}:{accessToken:'fixture-access'};
        const gmail='fixture-gmail-'+path+'-'+suffix+'@gmail.com';emails.push(gmail);
        const gmailUser=(await db.query("INSERT INTO users(full_name,email) VALUES('OTP Gmail',$1) RETURNING id",[gmail])).rows[0].id;
        profile={sub:subject('gmail-'+path),email:gmail.toUpperCase(),email_verified:true,name:'Google Gmail'};
        assert.equal((await invoke()).user.id,gmailUser);
        const workspace=email('workspace-'+path);
        profile={sub:subject('workspace-'+path),email:workspace,email_verified:true,hd:'example.test',name:'Google Workspace'};
        assert.equal((await invoke()).user.email,workspace);

        const external=email('external-'+path);
        const otpUser=(await db.query("INSERT INTO users(full_name,email,avatar_url) VALUES('Untouched OTP profile',$1,'original-avatar') RETURNING *",[external])).rows[0];
        const newExternal=subject('external-'+path);profile={sub:newExternal,email:external,email_verified:true,name:'Must not replace profile',picture:'must-not-replace-avatar'};
        const before=(await db.query('SELECT count(*)::int AS total FROM users')).rows[0].total;
        const response=await request('/google',body());assert.equal(response.status,409);assert.equal((await response.json()).error,instruction);
        assert.deepEqual((await db.query('SELECT * FROM users WHERE id=$1',[otpUser.id])).rows[0],otpUser);
        assert.equal((await db.query("SELECT 1 FROM auth_identities WHERE provider='google' AND provider_key=$1",[newExternal])).rowCount,0);
        assert.equal((await db.query('SELECT count(*)::int AS total FROM users')).rows[0].total,before);

        profile={sub:subject('external-new-'+path),email:email('new-external-'+path),email_verified:true,hd:'   ',name:'No orphan account'};
        await assert.rejects(invoke(),error=>error.status===409&&error.message===instruction);
        assert.equal((await db.query('SELECT count(*)::int AS total FROM users')).rows[0].total,before);

        const bound=subject('existing-'+path);
        await db.query("INSERT INTO auth_identities(user_id,provider,provider_key) VALUES($1,'google',$2)",[otpUser.id,bound]);
        profile={sub:bound,email:email('changed-external-'+path),email_verified:true,name:'Ignored new name'};
        const existing=await invoke();assert.equal(existing.user.id,otpUser.id);assert.equal(existing.user.email,external);assert.equal(existing.user.full_name,otpUser.full_name);

        profile={sub:subject('unverified-'+path),email:external,email_verified:false,name:'Unverified Google identity'};
        const separate=await invoke();assert.equal(separate.user.email,null);assert.notEqual(separate.user.id,otpUser.id);
        for(const invalid of ['invalid-provider-email',42,'bad\n@example.test']) {
          profile={sub:subject('malformed-'+path+'-'+googleIds.length),email:invalid,email_verified:true};
          await assert.rejects(invoke(),error=>error.status===400);
        }
      }
      const callsBefore=infoCalls;OAuth2Client.prototype.getTokenInfo=async()=>({aud:'untrusted-client',scopes:['openid','profile','email']});
      await assert.rejects(authService.handleGoogleAuth({accessToken:'fixture-access'}),error=>error.status===400);assert.equal(infoCalls,callsBefore);
      OAuth2Client.prototype.getTokenInfo=googleInfoOriginal;
      globalThis.fetch=async()=>{throw new Error('Unexpected upstream request');};
    });

    await context.test('Google transport overrides provider retry options and aborts within one budget', async()=>{
      const prototype=Object.getPrototypeOf(new OAuth2Client().transporter);const requestOriginal=prototype.request;
      const verifyPrevious=OAuth2Client.prototype.verifyIdToken;const timeoutOriginal=AbortSignal.timeout;
      const controller=new AbortController();let entered;const ready=new Promise(resolve=>{entered=resolve;});let calls=0;
      AbortSignal.timeout=milliseconds=>{assert.equal(milliseconds,10000);return controller.signal;};
      prototype.request=options=>{
        calls++;assert.equal(options.signal,controller.signal);assert.equal(options.timeout,10000);assert.equal(options.retry,false);assert.equal(options.retryConfig.retry,0);
        entered();return new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new Error('fixture cancelled Google transport')),{once:true}));
      };
      OAuth2Client.prototype.verifyIdToken=function(){return this.transporter.request({url:'https://google.invalid/certs',retry:true,retryConfig:{retry:3}});};
      try {const pending=authService.handleGoogleAuth({idToken:'fixture-token'});await ready;controller.abort();await assert.rejects(pending,error=>error.status===503);assert.equal(calls,1);}
      finally{prototype.request=requestOriginal;OAuth2Client.prototype.verifyIdToken=verifyPrevious;AbortSignal.timeout=timeoutOriginal;}
    });

    await context.test('database availability errors return503 without exposing internal detail',async()=>{
      const original=db.connect;db.connect=async()=>{throw new Error('fixture private database details');};
      try {const response=await request('/send-otp',{email:email('db-failure')});assert.equal(response.status,503);assert.equal(JSON.stringify(await response.json()).includes('private database details'),false);}
      finally{db.connect=original;}
    });
  } finally {
    globalThis.fetch=fetchOriginal;nodemailer.createTransport=transportOriginal;openwaService.sendOtp=whatsappOriginal;OAuth2Client.prototype.verifyIdToken=googleOriginal;OAuth2Client.prototype.getTokenInfo=googleInfoOriginal;
    await db.query("DELETE FROM users WHERE email=ANY($1::text[]) OR phone_number=ANY($2::text[]) OR id IN (SELECT user_id FROM auth_identities WHERE provider='google' AND provider_key=ANY($3::text[]))",[emails,phones,googleIds]);
    await db.query('DELETE FROM email_otps WHERE email=ANY($1::text[])',[emails]);await db.query('DELETE FROM phone_otps WHERE phone_number=ANY($1::text[])',[phones]);
    await new Promise(resolve=>server.close(resolve));await db.end();
  }
});
