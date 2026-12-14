import { activityOutcome } from '../history/history.service.js';
import { db } from '../../config/database.js';
import { ENV } from '../../config/env.js';
import { authenticateToken, type AuthenticatedRequest } from '../auth/auth.middleware.js';
import { canAccessHome, findOwnedDevice, ownsHome } from '../homes/home.access.js';
import { homeService } from '../homes/home.service.js';
import { Router, type Response, type NextFunction } from 'express';
import { deviceService, DeviceCommandError, SwitchCommandError, SwitchDisplayConfigError } from './device.service.js';
import { GatePulseError } from './gate-pulse.js';
import { managementFailure, managementId } from '../homes/management.service.js';
import { provisioningFailure } from './provisioning.policy.js';
import { WaterTankError, waterTankService } from './water-tank.service.js';

export const deviceRouter = Router();

deviceRouter.use(authenticateToken);
const managementError = (res: Response, error: unknown) => {
  const failure = managementFailure(error);
  return res.status(failure.status).json({ success: false, error: failure.message });
};
deviceRouter.param('homeId', async (req: AuthenticatedRequest, res, next, homeId) => {
  try {
    homeId = managementId(homeId);
    const listing = req.method === 'GET' && /^\/home\/[^/]+\/?$/.test(req.path);
    if (!req.user || !await (listing ? canAccessHome(req.user.id, homeId) : ownsHome(req.user.id, homeId))) {
      return res.status(404).json({ success: false, error: 'Location not found' });
    }
    req.params.homeId = homeId;
    next();
  } catch (error) {
    return managementError(res, error);
  }
});
deviceRouter.param('id', async (req: AuthenticatedRequest, res: Response, next: NextFunction, id: string) => {
  try {
    if (!id || id.length > 64 || /[\u0000-\u001f\u007f]/.test(id)) return res.status(400).json({ success: false, error: 'Invalid device ID.' });
    const displayControl = req.method === 'PATCH' && (/^\/[^/]+\/switches\/[^/]+\/display-config\/?$/.test(req.path) || /^\/[^/]+\/display-config\/?$/.test(req.path));
    const readLevelRequest = req.method === 'POST' && /^\/[^/]+\/water-levels\/request\/?$/.test(req.path);
    const includeMembers = req.method === 'GET' || readLevelRequest || displayControl || (req.method === 'POST' && req.path.replace(/\/$/, '').endsWith('/action'));
    const device = req.user && await findOwnedDevice(req.user.id, id, includeMembers, req.method !== 'GET' && !readLevelRequest);
    if (!device) return res.status(404).json({ success: false, error: 'Device not found' });
    res.locals.managementDeviceId = device.id;
    req.params.id = device.device_id;
    next();
  } catch (error) {
    return managementError(res, error);
  }
});

deviceRouter.get('/', async (req: AuthenticatedRequest, res) => {
  try {
    const homes = await homeService.getAccessibleHomes(req.user!.id);
    const devices = (await Promise.all(homes.map(home => deviceService.getDevicesByHome(home.id, req.user!.id)))).flat();
    return res.json({ success: true, devices });
  } catch (error) {
    return res.status(503).json({ success: false, error: 'Could not load devices. Please try again.' });
  }
});

deviceRouter.get('/home/:homeId/pairing-config', (_req, res) => {
  if (!ENV.MQTT_DEVICE_USERNAME || !ENV.MQTT_DEVICE_PASSWORD) {
    return res.status(503).json({ success: false, error: 'Device setup is not configured. Please contact support.' });
  }
  res.setHeader('Cache-Control', 'no-store');
  return res.json({
    environment: ENV.APP_ENV,
    apiBaseUrl: ENV.API_PUBLIC_BASE_URL,
    mqttHost: ENV.MQTT_PUBLIC_HOST,
    mqttPort: ENV.MQTT_PUBLIC_PORT,
    mqttUsername: ENV.MQTT_DEVICE_USERNAME,
    mqttPassword: ENV.MQTT_DEVICE_PASSWORD,
  });
});

// POST /api/devices/provision - Provision physical device with parent and child endpoints
deviceRouter.post('/provision', async (req: AuthenticatedRequest, res) => {
  try {
    const result = await deviceService.provisionDevice(req.body, req.user!.id);

    return res.status(201).json({
      success: true,
      ...result,
    });
  } catch (error: unknown) {
    const failure = provisioningFailure(error);
    return res.status(failure.status).json({ success: false, error: failure.message, code: failure.code });
  }
});

// GET /api/devices/home/:homeId - Get all devices with endpoints for a home
deviceRouter.get('/home/:homeId', async (req: AuthenticatedRequest, res) => {
  try {
    const homeId = Array.isArray(req.params.homeId) ? req.params.homeId[0] : req.params.homeId;
    const devices = await deviceService.getDevicesByHome(homeId, req.user!.id);
    return res.json({ success: true, devices });
  } catch (error: unknown) {
    return res.status(503).json({ success: false, error: 'Could not load devices in this location. Please try again.' });
  }
});

deviceRouter.patch('/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const device = await deviceService.updateDevice(req.user!.id, String(res.locals.managementDeviceId), req.body);
    return res.json({ success: true, device });
  } catch (error) {
    return managementError(res, error);
  }
});

deviceRouter.delete('/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const deleted = await deviceService.deleteDevice(req.user!.id, String(res.locals.managementDeviceId));
    return res.json({ success: true, ...deleted });
  } catch (error) {
    return managementError(res, error);
  }
});

// Device middleware checks home access before this query.
deviceRouter.get('/:id/pairing-status', async (req, res) => {
  const after = typeof req.query.after === 'string' && req.query.after.length <= 64 ? new Date(req.query.after) : null;
  if (!after || !Number.isFinite(after.getTime())) {
    return res.status(400).json({ success: false, error: 'A valid setup start time is required.', code: 'INVALID_PAIRING_BASELINE' });
  }
  try {
    const result = await db.query(
      `SELECT (is_online IS TRUE AND last_seen_at > $2::timestamptz
        AND last_seen_at > clock_timestamp() - INTERVAL '12 seconds') AS online, last_seen_at
       FROM devices WHERE id = $1`,
      [res.locals.managementDeviceId, after.toISOString()]
    );
    res.setHeader('Cache-Control', 'no-store');
    const row = result.rows[0];
    if (!row) return res.status(404).json({ success: false, error: 'Device not found.' });
    return res.json({ online: row?.online === true, lastSeenAt: row?.online === true ? row.last_seen_at : null });
  } catch (error) {
    return res.status(503).json({ success: false, error: 'Could not check device connectivity. Please try again.', code: 'PAIRING_STATUS_UNAVAILABLE' });
  }
});

const displayChannel = (value: unknown) => typeof value === 'string' && /^(?:[1-9]|1[0-2])$/.test(value) && String(Number(value)) === value ? Number(value) : null;
const displayConfigFailure = (res: Response, error: unknown) => res.status(error instanceof SwitchDisplayConfigError ? error.status : 503)
  .json({ success: false, error: error instanceof SwitchDisplayConfigError ? error.message : 'Could not complete device LED settings. Please try again.' });

deviceRouter.get('/:id/display-config', async (req: AuthenticatedRequest, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ success: true, ...await deviceService.getDeviceDisplayConfig(String(res.locals.managementDeviceId), req.user!.id) });
  } catch (error) { return displayConfigFailure(res, error); }
});

const waterTankFailure = (res: Response, error: unknown) => res.status(error instanceof WaterTankError ? error.status : 503)
  .json({ success: false, error: error instanceof WaterTankError ? error.message : 'Could not complete the tank request. Try again.',
    delivery: error instanceof WaterTankError ? error.delivery : 'not_sent', brokerAccepted: error instanceof WaterTankError && error.brokerAccepted, hardwareConfirmed: false });

deviceRouter.get('/:id/water-tank-config', async (req: AuthenticatedRequest, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ success: true, ...await waterTankService.getConfig(String(res.locals.managementDeviceId), req.user!.id) });
  } catch (error) { return waterTankFailure(res, error); }
});

deviceRouter.post('/:id/water-tank-config', async (req: AuthenticatedRequest, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ success: true, ...await waterTankService.updateConfig(String(res.locals.managementDeviceId), req.body, req.user!.id) });
  } catch (error) { return waterTankFailure(res, error); }
});

deviceRouter.post('/:id/water-levels/request', async (req: AuthenticatedRequest, res) => {
  try {
    if (req.body && (typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).length)) throw new WaterTankError('A level request does not accept settings or pump commands.', 400);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ success: true, ...await waterTankService.requestLevels(String(res.locals.managementDeviceId), req.user!.id) });
  } catch (error) { return waterTankFailure(res, error); }
});
deviceRouter.patch('/:id/display-config', async (req: AuthenticatedRequest, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ success: true, ...await deviceService.updateDeviceDisplayConfig(String(res.locals.managementDeviceId), req.body, req.user!.id) });
  } catch (error) { return displayConfigFailure(res, error); }
});

deviceRouter.get('/:id/switches/:channel/display-config', async (req: AuthenticatedRequest, res) => {
  const channel = displayChannel(req.params.channel);
  if (channel === null) return res.status(400).json({ success: false, error: 'Choose a switch number from 1 to 12.' });
  try {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ success: true, ...await deviceService.getSwitchDisplayConfig(String(res.locals.managementDeviceId), channel, req.user!.id) });
  } catch (error) { return displayConfigFailure(res, error); }
});

deviceRouter.patch('/:id/switches/:channel/display-config', async (req: AuthenticatedRequest, res) => {
  const channel = displayChannel(req.params.channel);
  if (channel === null) return res.status(400).json({ success: false, error: 'Choose a switch number from 1 to 12.' });
  try {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ success: true, ...await deviceService.updateSwitchDisplayConfig(String(res.locals.managementDeviceId), channel, req.body, req.user!.id) });
  } catch (error) { return displayConfigFailure(res, error); }
});

// GET /api/devices/:id - Get single device
deviceRouter.get('/:id', async (req, res, next) => {
  try {
    const result = await db.query('SELECT * FROM devices WHERE device_id = $1', [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ success: false, error: 'Device not found' });
    return res.json({ success: true, device: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

// POST /api/devices/:id/action - Control hardware switch channel (e.g. {"action":"on","channel":3})
deviceRouter.post('/:id/action', async (req, res) => {
  try {
    const id = String(res.locals.managementDeviceId);
    const { action, channel } = req.body;
    if (channel === undefined || channel === null) {
      return res.status(400).json({ success: false, error: 'Channel is required (1-8)' });
    }
    const chNum = typeof channel === 'number' ? channel : typeof channel === 'string' && /^(?:[1-9]|1[0-2])$/.test(channel) ? Number(channel) : NaN;
    if (action === 'pulse') {
      return res.json({ success: true, channel: 1, ...await deviceService.pulseGate(id, chNum, (req as AuthenticatedRequest).user!.id) });
    }
    if (action !== 'on' && action !== 'off' && action !== 'toggle') {
      return res.status(400).json({ success: false, error: 'Invalid switch action' });
    }

    const result = await deviceService.controlSwitch(id, chNum, action, undefined, (req as AuthenticatedRequest).user!.id);
    return res.json({ success: true, ...result });
  } catch (error: unknown) {
    const status = error instanceof GatePulseError ? error.status : error instanceof SwitchCommandError ? ['DATABASE_UNAVAILABLE','COMMAND_UNCONFIRMED','BROKER_UNAVAILABLE'].includes(error.code) ? 503 : 400 : 503;
    return res.status(status).json({ success: false, error: error instanceof GatePulseError || error instanceof SwitchCommandError ? error.message : 'Could not send the device command. Please try again.', ...(error instanceof SwitchCommandError ? { code: error.code } : {}) });
  }
});

// PUT & POST /api/devices/:id/switches/config - Update switch names and icons across devices
const handleSwitchConfigsUpdate = async (req: any, res: any) => {
  try {
    const id = String(res.locals.managementDeviceId);
    const configs = req.body.configs || req.body.switchConfigs || req.body;
    if (!Array.isArray(configs)) {
      return res.status(400).json({ success: false, error: 'Array of switch configurations is required' });
    }
    const result = await deviceService.updateSwitchConfigs(id, configs);
    return res.json({ success: true, ...result });
  } catch (error: unknown) {
    return res.status(error instanceof DeviceCommandError ? error.status : 503).json({ success: false, error: error instanceof DeviceCommandError ? error.message : 'Could not save switch names and icons. Please try again.' });
  }
};

deviceRouter.put('/:id/switches/config', handleSwitchConfigsUpdate);
deviceRouter.post('/:id/switches/config', handleSwitchConfigsUpdate);
deviceRouter.put('/:id/switch-configs', handleSwitchConfigsUpdate);
deviceRouter.post('/:id/switch-configs', handleSwitchConfigsUpdate);

// POST /api/devices/:id/reset-energy - Reset energy counter on hardware and database
deviceRouter.post(['/:id/reset-energy', '/:id/reset_energy'], async (req, res) => {
  try {
    const receipt = await deviceService.resetEnergy(String(res.locals.managementDeviceId), (req as AuthenticatedRequest).user!.id);
    return res.json({ success: true, ...receipt });
  } catch (error: unknown) {
    return res.status(error instanceof DeviceCommandError ? error.status : 503).json({ success: false, error: error instanceof DeviceCommandError ? error.message : 'Could not send the reset command. Please try again.', code: error instanceof DeviceCommandError ? error.code : 'COMMAND_UNAVAILABLE' });
  }
});

deviceRouter.get('/:id/activity', async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT a.id::text, a.channel, a.target, a.created_at, a.observed_at, a.failure, ${activityOutcome}
       FROM device_activity a JOIN devices d ON d.id = a.device_id
       WHERE d.device_id = $1 ORDER BY a.id DESC LIMIT 100`, [req.params.id]
    );
    res.json({ entries: result.rows });
  } catch (error) { next(error); }
});

deviceRouter.get('/:id/energy', async (req, res, next) => {
  try {
    const monthly = req.query.period === 'month';
    const result = await db.query(
      `SELECT to_char(date_trunc(CASE WHEN $2 THEN 'month' ELSE 'day' END, u.day::timestamp),
            CASE WHEN $2 THEN 'YYYY-MM' ELSE 'YYYY-MM-DD' END) AS period, SUM(u.kwh)::float AS kwh,
            SUM(u.samples)::int AS samples, MIN(u.first_report_at) AS "firstReportedAt",
            MAX(u.last_report_at) AS "lastReportedAt", SUM(u.timestamped_samples)::int AS "timestampedSamples",
            SUM(u.unallocated_kwh)::float AS "unallocatedKwh",SUM(u.gaps)::int AS gaps,SUM(u.allocated_samples)::int AS "allocatedSamples",
            BOOL_OR(u.quality_flags ? 'legacy_unverified') AS "legacyUnverified"
         FROM energy_usage u JOIN devices d ON d.id = u.device_id
         WHERE d.device_id = $1 AND u.day >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date -
            CASE WHEN $2 THEN INTERVAL '11 months' + (EXTRACT(DAY FROM (NOW() AT TIME ZONE 'Asia/Kolkata')) - 1) * INTERVAL '1 day'
            ELSE INTERVAL '29 days' END
         GROUP BY 1 ORDER BY 1`, [req.params.id, monthly]
    );
    const thresholds = await db.query(
      'SELECT t.watts::float FROM energy_thresholds t JOIN devices d ON d.id = t.device_id WHERE d.device_id = $1',
      [req.params.id]
    );
    const freshness = (await db.query('SELECT energy_reported_at,energy_measured_at,energy_time_verified,energy_quality FROM devices WHERE device_id=$1', [req.params.id])).rows[0];
    const gaps=await db.query(`SELECT r.interval_start_at AS "startAt",r.interval_end_at AS "endAt",r.unallocated_kwh::float AS kwh,r.quality AS reason
      FROM energy_readings r JOIN devices d ON d.id=r.device_id WHERE d.device_id=$1 AND r.quality NOT IN ('measured_interval','out_of_order')
      ORDER BY r.interval_end_at DESC,r.id DESC LIMIT 20`,[req.params.id]);
    res.json({ periods: result.rows, watts: thresholds.rows[0]?.watts ?? null,
      lastReportedAt: freshness?.energy_reported_at ?? null, sourceTimeVerified: freshness?.energy_time_verified === true,
      measuredAt:freshness?.energy_measured_at??null,quality:freshness?.energy_quality??null,gaps:gaps.rows,
      maximumDelayHours:24,physicalMeterValidated:false,refreshedAt: new Date().toISOString() });
  } catch (error) { next(error); }
});

deviceRouter.put('/:id/energy-threshold', async (req, res, next) => {
  const watts: unknown = req.body?.watts;
  if (watts !== null && (typeof watts !== 'number' || !Number.isFinite(watts) || watts <= 0 || watts > 1e9)) {
    return res.status(400).json({ error: 'Enter a positive power threshold in watts' });
  }
  try {
    if (watts === null) {
      await db.query('DELETE FROM energy_thresholds t USING devices d WHERE d.id = t.device_id AND d.device_id = $1', [req.params.id]);
    } else {
      const saved = await db.query(
        `INSERT INTO energy_thresholds (device_id, watts, above)
         SELECT id, $2, COALESCE(power >= $2, false) FROM devices
         WHERE device_id = $1 AND model_code IN ('EM1','EMS1','EM3','EMS3')
         ON CONFLICT (device_id) DO UPDATE SET watts = EXCLUDED.watts, above = EXCLUDED.above
         RETURNING device_id`, [req.params.id, watts]
      );
      if (!saved.rowCount) return res.status(404).json({ error: 'Energy meter not found' });
    }
    return res.json({ success: true });
  } catch (error) { next(error); }
});
