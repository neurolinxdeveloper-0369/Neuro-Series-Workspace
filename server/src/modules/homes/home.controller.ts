import { canAccessHome, ownsHome } from './home.access.js';
import { Router, type Response } from 'express';
import { homeService } from './home.service.js';
import { authenticateToken, type AuthenticatedRequest } from '../auth/auth.middleware.js';
import type { PropertyType } from './home.types.js';
import { managementFailure, managementId, managementName } from './management.service.js';
import { deviceService, SwitchDisplayConfigError } from '../devices/device.service.js';
import { socketManager } from '../websocket/socket.server.js';

export const homeRouter = Router();

// Protect all home endpoints with JWT authentication
homeRouter.use(authenticateToken);
const managementError = (res: Response, error: unknown) => {
  const failure = managementFailure(error);
  return res.status(failure.status).json({ success: false, error: failure.message });
};
homeRouter.param('id', async (req: AuthenticatedRequest, res, next, id) => {
  try {
    id = managementId(id);
    const roomListing = req.method === 'GET' && /^\/[^/]+\/rooms\/?$/.test(req.path);
    const displayControl = req.method === 'POST' && /^\/[^/]+\/devices\/config\/?$/.test(req.path);
    if (!req.user || !await (roomListing || displayControl ? canAccessHome(req.user.id, id) : ownsHome(req.user.id, id))) {
      return res.status(404).json({ success: false, error: 'Location not found' });
    }
    req.params.id = id;
    next();
  } catch (error) {
    return managementError(res, error);
  }
});

homeRouter.post('/:id/devices/config', async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const homeId = String(req.params.id);
    return res.json({ success: true, ...await deviceService.updateHomeDisplayConfig(homeId, req.body, req.user!.id) });
  } catch (error) {
    return res.status(error instanceof SwitchDisplayConfigError ? error.status : 503).json({ success: false,
      error: error instanceof SwitchDisplayConfigError ? error.message : 'Could not complete device LED settings. Please try again.' });
  }
});

// GET /api/homes - List all homes for logged-in user
homeRouter.get('/', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }

    const homes = await homeService.getAccessibleHomes(userId);
    return res.json({ success: true, homes });
  } catch (error: unknown) {
    return res.status(503).json({ success: false, error: 'Could not load locations. Please try again.' });
  }
});

// GET /api/homes/:id/wifi - Get saved home Wi-Fi credentials for hardware provisioning
homeRouter.get('/:id/wifi', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    const homeId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!userId || !homeId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }

    const wifi = await homeService.getHomeWifiCredentials(homeId, userId);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ success: true, wifi });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch home Wi-Fi';
    return res.status(500).json({ success: false, error: message });
  }
});

// POST /api/homes - Create a new home
homeRouter.post('/', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }

    const {
      name,
      property_type,
      floor_count,
      address_line,
      city,
      latitude,
      longitude,
      timezone,
      default_wifi_ssid,
      wifi_password,
    } = req.body ?? {};

    const homeName = managementName(name, 'Home name');

    const validPropertyTypes: PropertyType[] = ['Flat', 'Apartment', 'Villa', 'House', 'Office', 'Building'];
    const pType = validPropertyTypes.includes(property_type) ? (property_type as PropertyType) : 'House';

    const home = await homeService.createHome(userId, {
      name: homeName,
      property_type: pType,
      floor_count: Number(floor_count) || 1,
      address_line,
      city,
      latitude: latitude !== undefined && latitude !== null ? Number(latitude) : undefined,
      longitude: longitude !== undefined && longitude !== null ? Number(longitude) : undefined,
      timezone,
      default_wifi_ssid,
      wifi_password,
    });

    return res.status(201).json({ success: true, home });
  } catch (error: unknown) {
    return managementError(res, error);
  }
});

// GET /api/homes/:id - Get single home details
homeRouter.get('/:id', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }

    const homeId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const home = await homeService.getHomeById(homeId, userId);
    if (!home) {
      return res.status(404).json({ success: false, error: 'Home not found' });
    }

    return res.json({ success: true, home });
  } catch (error: unknown) {
    return res.status(503).json({ success: false, error: 'Could not load this location. Please try again.' });
  }
});

// PUT /api/homes/:id - Update home details
homeRouter.route('/:id').put(updateHome).patch(updateHome);
async function updateHome(req: AuthenticatedRequest, res: Response) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }

    const homeId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const updated = await homeService.updateHome(homeId, userId, req.body);
    if (!updated) {
      return res.status(404).json({ success: false, error: 'Home not found or update failed' });
    }

    return res.json({ success: true, home: updated });
  } catch (error: unknown) {
    return managementError(res, error);
  }
}

// DELETE /api/homes/:id - Delete a home
homeRouter.delete('/:id', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }

    const homeId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const deleted = await homeService.deleteHome(homeId, userId, id => deviceService.hasActiveGatePulse(id));
    return res.json({ success: true, ...deleted });
  } catch (error: unknown) {
    return managementError(res, error);
  }
});

homeRouter.post('/join', async (req: AuthenticatedRequest, res, next) => {
  try {
    const code = req.body?.code;
    const homeId = typeof code === 'string' ? await homeService.redeemInvite(code, req.user!.id) : null;
    if (!homeId) return res.status(400).json({ success: false, error: 'This invitation is invalid, expired, or for a different account.' });
    return res.json({ success: true, homeId });
  } catch (error) {
    next(error);
  }
});

// GET /api/homes/:id/rooms - Get all rooms
homeRouter.get('/:id/rooms', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const homeId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const rooms = await homeService.getRoomsByHome(homeId, req.user!.id);
    return res.json({ success: true, rooms });
  } catch (error: unknown) {
    return res.status(503).json({ success: false, error: 'Could not load rooms. Please try again.' });
  }
});

// POST /api/homes/:id/rooms - Create a room
homeRouter.post('/:id/rooms', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const homeId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const name = managementName(req.body?.name, 'Room name');
    const room = await homeService.createRoom(homeId, name);
    return res.status(201).json({ success: true, room });
  } catch (error: unknown) {
    return managementError(res, error);
  }
});

// PATCH /api/homes/:id/rooms/:roomId - Owner-only room rename
homeRouter.patch('/:id/rooms/:roomId', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 || !Object.hasOwn(body, 'name')) {
      return res.status(400).json({ success: false, error: 'Choose a room name to change.' });
    }
    const room = await homeService.renameRoom(String(req.params.id), String(req.params.roomId), req.user!.id, body.name);
    return res.json({ success: true, room });
  } catch (error) { return managementError(res, error); }
});

// DELETE /api/homes/:id/rooms/:roomId - Delete a room
homeRouter.delete('/:id/rooms/:roomId', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const homeId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const roomId = Array.isArray(req.params.roomId) ? req.params.roomId[0] : req.params.roomId;
    const deleted = await homeService.deleteRoom(homeId, roomId, req.user!.id, id => deviceService.hasActiveGatePulse(id));
    return res.json({ success: true, ...deleted });
  } catch (error: unknown) {
    return managementError(res, error);
  }
});

homeRouter.post('/:id/invitations', async (req: AuthenticatedRequest, res) => {
  try {
    const homeId = String(req.params.id);
    const email = req.body?.email;
    if (email != null && typeof email !== 'string') return res.status(400).json({ success: false, error: 'Invalid email' });
    const invitation = await homeService.createInvite(homeId, req.user!.id, email, req.body?.access);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(201).json({ success: true, ...invitation });
  } catch (error) {
    return res.status(400).json({ success: false, error: error instanceof Error ? error.message : 'Could not create invitation' });
  }
});

homeRouter.delete('/:id/invitations/:inviteId', async (req, res, next) => {
  try {
    const revoked = await homeService.revokeInvite(String(req.params.id), String(req.params.inviteId));
    if (!revoked) return res.status(404).json({ success: false, error: 'Pending invitation not found' });
    return res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

// GET /api/homes/:id/invitations - List invitations
homeRouter.get('/:id/invitations', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const homeId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const invitations = await homeService.getInvitations(homeId);
    return res.json({ success: true, invitations });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch invitations';
    return res.status(500).json({ success: false, error: message });
  }
});

homeRouter.get('/:id/members', async (req, res, next) => {
  try {
    return res.json({ success: true, members: await homeService.listMembers(String(req.params.id)) });
  } catch (error) {
    next(error);
  }
});

homeRouter.delete('/:id/members/:userId', async (req, res, next) => {
  try {
    if (!await homeService.removeMember(String(req.params.id), String(req.params.userId))) {
      return res.status(404).json({ success: false, error: 'Member not found' });
    }
    socketManager.invalidateUserAccess(String(req.params.userId));
    return res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

homeRouter.patch('/:id/members/:userId', async (req, res) => {
  try {
    const updated = await homeService.updateMember(String(req.params.id), String(req.params.userId), req.body);
    if (updated) socketManager.invalidateUserAccess(String(req.params.userId));
    return res.status(updated ? 200 : 404).json({ success: updated });
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid member access' });
  }
});
