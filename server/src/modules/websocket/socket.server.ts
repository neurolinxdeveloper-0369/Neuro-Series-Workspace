import { memberDeviceScope } from '../homes/home.access.js';
import { WebSocketServer, WebSocket } from 'ws';
import type { Server } from 'http';
import { activeSessionHashes, SessionError, sessionTokenHash, verifyActiveSession, verifySessionToken, type ActiveSession } from '../auth/session.service.js';
import { db } from '../../config/database.js';
import { verifyOtaSession } from '../ota/ota.auth.js';

class SocketManager {
  private sessions = new Map<WebSocket, ActiveSession>();
  private pendingSessions = new Map<WebSocket, { id: string; tokenHash: string }>();
  private otaSessions = new Map<WebSocket, ReturnType<typeof verifyOtaSession>>();

  private closeSession(client: WebSocket, code: number, message: string) {
    this.sessions.delete(client);
    this.pendingSessions.delete(client);
    this.otaSessions.delete(client);
    client.close(code, message);
  }

  private async revalidateSessions(recipients: Array<[WebSocket, ActiveSession]>) {
    const current = recipients.filter(([client,session]) => this.sessions.get(client) === session && client.readyState === WebSocket.OPEN);
    if (!current.length) return;
    try {
      const allowed = await activeSessionHashes(current.map(([,session]) => session));
      for (const [client,session] of current) {
        if (this.sessions.get(client) !== session) continue;
        if (session.expiresAt <= Date.now() || !allowed.has(session.tokenHash)) this.closeSession(client,1008,'Session is no longer valid');
      }
    } catch {
      // A temporary state-store failure must not masquerade as expired credentials.
      for (const [client,session] of current) if (this.sessions.get(client) === session) this.closeSession(client,1013,'Session verification unavailable');
    }
  }

  public init(server: Server) {
    const wss = new WebSocketServer({ noServer: true, maxPayload: 8192 });
    server.on('upgrade', (request, socket, head) => {
      const path = request.url?.split('?')[0];
      if (path !== '/ws' && path !== '/neuro-series/ws') {
        socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        return;
      }
      wss.handleUpgrade(request, socket, head, client => wss.emit('connection', client, request));
    });
    let checking = false;
    let lastStateCheck = 0;
    const watchdog = setInterval(() => {
      const recipients: Array<[WebSocket, ActiveSession]> = [];
      for (const client of wss.clients) {
        const session = this.sessions.get(client);
        const ota = this.otaSessions.get(client);
        if (session && session.expiresAt <= Date.now()) this.closeSession(client,1008,'Session expired');
        else if (ota && ota.expiresAt <= Date.now()) this.closeSession(client,1008,'OTA session expired');
        else if (session) recipients.push([client,session]);
      }
      if (checking || !recipients.length || Date.now()-lastStateCheck < 5000) return;
      checking = true; lastStateCheck = Date.now();
      void this.revalidateSessions(recipients).finally(() => { checking = false; });
    },1000);
    watchdog.unref();
    server.on('close', () => {
      clearInterval(watchdog);
      for (const client of wss.clients) this.closeSession(client,1001,'Server stopped');
    });
    wss.on('connection', ws => {
      const authTimeout = setTimeout(() => this.closeSession(ws,1008,'Authentication required'),5000);
      let verificationTimeout: ReturnType<typeof setTimeout> | undefined;
      ws.once('message', async message => {
        clearTimeout(authTimeout);
        try {
          const data = JSON.parse(message.toString());
          if (data.type === 'OTA_AUTH' && typeof data.token === 'string') {
            const session = verifyOtaSession(data.token);
            if (ws.readyState !== WebSocket.OPEN) return;
            this.otaSessions.set(ws,session);
            ws.send(JSON.stringify({type:'CONNECTION_ACK'}));
            return;
          }
          if (data.type !== 'AUTH' || typeof data.token !== 'string') throw new Error('Invalid authentication');
          const claims = verifySessionToken(data.token);
          this.pendingSessions.set(ws,{id:claims.id,tokenHash:sessionTokenHash(data.token)});
          verificationTimeout = setTimeout(() => this.closeSession(ws,1013,'Session verification unavailable'),5000);
          const session = await verifyActiveSession(data.token);
          if (ws.readyState !== WebSocket.OPEN || !this.pendingSessions.has(ws)) return;
          this.pendingSessions.delete(ws);
          this.sessions.set(ws,session);
          ws.send(JSON.stringify({type:'CONNECTION_ACK'}));
        } catch (error) {
          this.closeSession(ws,error instanceof SessionError && error.status === 503 ? 1013 : 1008,
            error instanceof SessionError && error.status === 503 ? 'Session verification unavailable' : 'Invalid authentication');
        } finally { if (verificationTimeout) clearTimeout(verificationTimeout); }
      });
      ws.on('error', () => ws.terminate());
      ws.on('close', () => {
        clearTimeout(authTimeout);
        if (verificationTimeout) clearTimeout(verificationTimeout);
        this.sessions.delete(ws); this.pendingSessions.delete(ws); this.otaSessions.delete(ws);
      });
    });
  }

  public revokeSession(tokenHash: string) {
    for (const [client,session] of this.sessions) if (session.tokenHash === tokenHash) this.closeSession(client,1008,'Session signed out');
    for (const [client,session] of this.pendingSessions) if (session.tokenHash === tokenHash) this.closeSession(client,1008,'Session signed out');
  }

  public revokeUserSessions(userId: string) {
    for (const [client,session] of this.sessions) if (session.id === userId) this.closeSession(client,1008,'Account deleted');
    for (const [client,session] of this.pendingSessions) if (session.id === userId) this.closeSession(client,1008,'Account deleted');
  }

  /** Discard in-flight permission snapshots when home membership changes. */
  public invalidateUserAccess(userId: string) {
    for (const [client,session] of this.sessions) if (session.id === userId) this.closeSession(client,1012,'Home access changed; reconnect to refresh permissions');
    for (const [client,session] of this.pendingSessions) if (session.id === userId) this.closeSession(client,1012,'Home access changed; reconnect to refresh permissions');
  }

  public broadcastOtaUpdate(job: Record<string, unknown>) {
    const { id, device_id, status, progress, detail, updated_at } = job;
    const payload = JSON.stringify({ type: 'OTA_UPDATE', job: { id, device_id, status, progress, detail, updated_at } });
    for (const [client, session] of this.otaSessions) {
      if (session.expiresAt <= Date.now()) { this.closeSession(client,1008,'OTA session expired'); continue; }
      if (client.readyState === WebSocket.OPEN) client.send(payload);
    }
  }

  public broadcastDeviceUpdate(deviceId: string, state: Record<string, unknown>) {
    if (!this.sessions.size) return;
    const recipients = [...this.sessions];
    void (async () => {
      const result = await db.query(
        `SELECT h.owner_id AS user_id FROM devices d JOIN homes h ON h.id = d.home_id WHERE d.device_id = $1
         UNION SELECT m.user_id FROM devices d JOIN home_members m ON m.home_id = d.home_id WHERE d.device_id = $1 AND ${memberDeviceScope}`,
        [deviceId]
      );
      const allowedUsers = new Set(result.rows.map(row=>row.user_id));
      const candidates = recipients.filter(([client,session]) => this.sessions.get(client) === session && client.readyState === WebSocket.OPEN);
      const allowedSessions = await activeSessionHashes(candidates.map(([,session])=>session));
      const payload = JSON.stringify({type:'DEVICE_STATE_CHANGED',deviceId,state,timestamp:new Date().toISOString()});
      for (const [client,session] of candidates) {
        // Logout/account removal can complete while either database await is pending.
        if (this.sessions.get(client) !== session || client.readyState !== WebSocket.OPEN) continue;
        if (session.expiresAt <= Date.now() || !allowedSessions.has(session.tokenHash)) { this.closeSession(client,1008,'Session is no longer valid'); continue; }
        if (allowedUsers.has(session.id)) client.send(payload);
      }
    })().catch(() => {
      for (const [client,session] of recipients) if (this.sessions.get(client) === session) this.closeSession(client,1013,'Session verification unavailable');
    });
  }
}

export const socketManager = new SocketManager();
