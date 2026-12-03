import { authStorage } from './auth';
import { sessionStore } from './sessionStore';
import { Capacitor } from '@capacitor/core';

type DeviceUpdateHandler = (deviceId: string, state: any) => void;

class RealtimeSocketClient {
  private ws: WebSocket | null = null;
  private listeners = new Map<DeviceUpdateHandler, string>();
  private readyListeners = new Map<() => void, string>();
  private authenticated = false;
  private reconnectTimer: any = null;
  private identity = authStorage.getSessionIdentity();

  constructor() {
    sessionStore.subscribe(() => {
      const identity = authStorage.getSessionIdentity();
      if (identity === this.identity) return;
      this.identity = identity;
      this.disconnect();
      this.connect();
    });
  }

  private hasCurrentListeners() {
    return [...this.listeners.values()].some(identity => authStorage.isCurrentSession(identity));
  }

  public disconnect() {
    clearTimeout(this.reconnectTimer); this.reconnectTimer = null;
    const socket = this.ws; this.ws = null; this.authenticated = false;
    if (socket) { socket.onopen = null; socket.onmessage = null; socket.onclose = null; socket.onerror = null; socket.close(); }
  }

  private getSocketUrl(): string {
    const isNative = Capacitor.isNativePlatform() || 
      (typeof window !== 'undefined' && window.location.protocol === 'capacitor:');

    if (isNative) {
      return 'wss://neurolinx.in/neuro-series/ws';
    }

    if (typeof window !== 'undefined') {
      const loc = window.location;
      if (loc.hostname === 'localhost' || loc.hostname === '127.0.0.1') {
        return 'ws://localhost:3056/ws';
      }
      const proto = loc.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${loc.host}/neuro-series/ws`;
    }

    return 'wss://neurolinx.in/neuro-series/ws';
  }

  public connect() {
    const token = authStorage.getToken();
    if (!token || !this.hasCurrentListeners()) return;
    const identity = authStorage.getSessionIdentity();
    const current = () => authStorage.isCurrentSession(identity) && sessionStore.getSnapshot().token === token;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    try {
      const url = this.getSocketUrl();
      console.log(`🔌 Connecting to Real-Time WebSocket at ${url}...`);
      this.ws = new WebSocket(url);

      const socket = this.ws;
      socket.onopen = () => { if (current()) socket.send(JSON.stringify({ type: 'AUTH', token })); else this.disconnect(); };

      this.ws.onmessage = (event) => {
        if (this.ws !== socket || !current()) return;
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'CONNECTION_ACK') {
            this.authenticated = true;
            for (const [listener, subscribedIdentity] of this.readyListeners) if (subscribedIdentity === identity) listener();
          } else if (data.type === 'DEVICE_STATE_CHANGED' && data.deviceId && data.state) {
            for (const [listener, subscribedIdentity] of this.listeners) {
              if (subscribedIdentity !== identity) continue;
              try {
                listener(data.deviceId, data.state);
              } catch (err) {
                console.error('Error in socket listener:', err);
              }
            }
          }
        } catch {
          // ignore non-json
        }
      };

      this.ws.onerror = (err) => {
        console.warn('Real-Time WebSocket notice:', err);
      };

      socket.onclose = event => {
        if (this.ws !== socket || !current()) return;
        this.ws = null;
        this.authenticated = false;
        if (event.code === 1008) { sessionStore.clearSession('invalid', identity); return; }
        if (this.hasCurrentListeners()) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(() => {
            this.connect();
          }, 3000);
        }
      };
    } catch (e) {
      console.warn('Could not establish WebSocket connection:', e);
    }
  }

  public subscribe(handler: DeviceUpdateHandler): () => void {
    this.listeners.set(handler, authStorage.getSessionIdentity());
    this.connect();
    return () => {
      this.listeners.delete(handler);
      if (!this.hasCurrentListeners()) this.disconnect();
    };
  }

  public onReady(handler: () => void): () => void {
    this.readyListeners.set(handler, authStorage.getSessionIdentity());
    return () => { this.readyListeners.delete(handler); };
  }

  public isReady() {
    return this.authenticated;
  }
}

export const realtimeSocket = new RealtimeSocketClient();
