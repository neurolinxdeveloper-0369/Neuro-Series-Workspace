import { initializeHistory } from './modules/history/history.service.js';
import { initializeNotifications, notificationRouter } from './modules/notifications/notification.controller.js';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { authRouter } from './modules/auth/auth.controller.js';
import { deviceRouter } from './modules/devices/device.controller.js';
import { homeRouter } from './modules/homes/home.controller.js';
import { routineRouter } from './modules/routines/routine.controller.js';
import { aiRouter } from './modules/ai/ai.controller.js';
import { webhookRouter } from './modules/webhook/webhook.controller.js';
import { authService } from './modules/auth/auth.service.js';
import { homeService } from './modules/homes/home.service.js';
import { deviceService } from './modules/devices/device.service.js';
import { routineService } from './modules/routines/routine.service.js';
import { otaRouter } from './modules/ota/ota.controller.js';
import { otaService } from './modules/ota/ota.service.js';
import { API_SERVICE, buildInfo } from './config/build-info.js';

export const app = express();

export async function initializeDatabase() {
  await authService.ensureTablesExist();
  await homeService.ensureTableExists();
  await deviceService.ensureTablesExist();
  await routineService.ensureTableExists();
  await initializeNotifications();
  await initializeHistory();
  await otaService.initialize();
  routineService.startSchedulerEngine();
}

// Security & Parsing
app.use(helmet({
  crossOriginResourcePolicy: false,
}));

app.use(cors({
  origin: true,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin'],
}));

// Express preflight
app.options('*', cors());

app.use(express.json());

// Health check endpoint
app.get(['/health', '/api/health', '/neuro-series/api/health'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    ...buildInfo(API_SERVICE, process.env.BUILD_REVISION),
  });
});

// API Routes - support multiple prefix variants for reverse proxy flexibility
app.use(['/neuro-series/api/auth', '/api/auth', '/auth'], authRouter);
app.use(['/neuro-series/api/devices', '/api/devices', '/devices'], deviceRouter);
app.use(['/neuro-series/api/v1/homes', '/api/v1/homes', '/v1/homes', '/neuro-series/api/homes', '/api/homes', '/homes'], homeRouter);
app.use(['/neuro-series/api/routines', '/api/routines', '/routines'], routineRouter);
app.use(['/neuro-series/api/notifications', '/api/notifications', '/notifications'], notificationRouter);
app.use(['/neuro-series/api/ai', '/api/ai', '/ai'], aiRouter);
app.use(['/neuro-series/api/ota', '/api/ota', '/ota'], otaRouter);
app.use([
  '/neuro-series/api/webhook',
  '/neuro-series/api/whatsapp',
  '/neuro-series/api/openwa',
  '/api/webhook',
  '/api/whatsapp',
  '/api/openwa',
  '/webhook',
  '/whatsapp'
], webhookRouter);

// 404 Handler
app.use((_req, res) => {
  res.status(404).json({ success: false, error: 'Endpoint not found' });
});
