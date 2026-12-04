import { api } from './api';

export type PropertyType = 'Flat' | 'Apartment' | 'Villa' | 'House' | 'Office' | 'Building';

export interface Home {
  id: string;
  owner_id: string;
  name: string;
  property_type: PropertyType;
  floor_count: number;
  address_line: string | null;
  city: string | null;
  latitude: number | null;
  longitude: number | null;
  timezone: string;
  default_wifi_ssid: string | null;
  has_wifi_configured?: boolean;
  access_role?: 'owner' | MemberAccess['role'];
  access_room_ids?: string[] | null;
  access_device_ids?: string[] | null;
  created_at: string;
  updated_at: string;
}

export interface CreateHomeInput {
  name: string;
  property_type: PropertyType;
  floor_count?: number;
  address_line?: string;
  city?: string;
  latitude?: number;
  longitude?: number;
  timezone?: string;
  default_wifi_ssid?: string;
  wifi_password?: string;
}

export interface Room {
  image_path?: string | null;
  id: string;
  home_id: string;
  name: string;
  created_at?: string;
}

export interface MemberAccess {
  role: 'view' | 'control';
  roomIds: string[] | null;
  deviceIds: string[] | null;
}

export type HomeMember = { id: string; full_name: string | null; role: MemberAccess['role']; room_ids: string[] | null; device_ids: string[] | null };

export interface HomeInvitation {
  id: string;
  home_id: string;
  invited_by: string;
  email: string;
  access_level: string;
  role?: MemberAccess['role'];
  room_ids?: string[] | null;
  device_ids?: string[] | null;
  expires_at?: string;
  status: string;
  created_at?: string;
}

const ACTIVE_HOME_KEY = 'neuro_active_home_id';

export const homeStorage = {
  getActiveHomeId: (): string | null => {
    return typeof window !== 'undefined' ? localStorage.getItem(ACTIVE_HOME_KEY) : null;
  },
  setActiveHomeId: (homeId: string): void => {
    if (typeof window !== 'undefined') {
      localStorage.setItem(ACTIVE_HOME_KEY, homeId);
    }
  },
  clearActiveHomeId: (): void => {
    if (typeof window !== 'undefined') {
      localStorage.removeItem(ACTIVE_HOME_KEY);
    }
  },
};

export const homeApi = {
  updateHomeName: async (homeId: string, name: string): Promise<Home> => {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 100 || /[\u0000-\u001f\u007f]/.test(trimmed)) throw new Error('Enter a home name of up to 100 characters.');
    const res = await api.put<{ success: boolean; home: Home }>(`/homes/${encodeURIComponent(homeId)}`, { name: trimmed });
    if (res.success !== true || !res.home || res.home.id !== homeId || typeof res.home.name !== 'string' || typeof res.home.owner_id !== 'string') throw new Error('The server did not confirm the updated home. Refresh and try again.');
    return res.home;
  },
  updateHomeWifi: async (homeId: string, ssid: string, password?: string): Promise<Home> => {
    const response = await api.put<{ success: boolean; home: Home }>(`/homes/${homeId}`, { default_wifi_ssid: ssid, ...(password !== undefined ? { wifi_password: password } : {}) });
    if (!response.success || !response.home) throw new Error('Could not save home Wi-Fi.');
    return response.home;
  },
  // Fetch all homes for current user
  getHomes: async (): Promise<Home[]> => {
    const res = await api.get<{ success: boolean; homes: Home[] }>('/homes');
    if (!res.success || !Array.isArray(res.homes)) throw new Error('Could not load locations.');
    return res.homes;
  },

  // Create a new home property
  createHome: async (input: CreateHomeInput): Promise<Home> => {
    const res = await api.post<{ success: boolean; home: Home }>('/homes', input);
    if (!res.success || !res.home) {
      throw new Error('Failed to create home');
    }
    homeStorage.setActiveHomeId(res.home.id);
    return res.home;
  },

  // Get home by ID
  getHomeById: async (homeId: string): Promise<Home | null> => {
    const res = await api.get<{ success: boolean; home: Home }>(`/homes/${homeId}`);
    return res.success ? res.home : null;
  },

  // Delete home
  deleteHome: async (homeId: string): Promise<boolean> => {
    const res = await api.del<{ success: boolean; deleted: { kind: 'home'; id: string } }>(`/homes/${encodeURIComponent(homeId)}`);
    if (res.success !== true || res.deleted?.kind !== 'home' || res.deleted.id !== homeId) throw new Error('The server did not confirm home deletion. Refresh before trying again.');
    if (homeStorage.getActiveHomeId() === homeId) {
      homeStorage.clearActiveHomeId();
    }
    return res.success;
  },

  // Get saved home Wi-Fi credentials for hardware provisioning
  getHomeWifiCredentials: async (homeId: string): Promise<{ ssid: string; password: string }> => {
    try {
      const res = await api.get<{ success: boolean; wifi: { ssid: string; password: string } }>(`/homes/${homeId}/wifi`);
      return res.success && res.wifi ? res.wifi : { ssid: '', password: '' };
    } catch {
      return { ssid: '', password: '' };
    }
  },

  // Get all rooms for a home
  getRooms: async (homeId: string, options: { signal?: AbortSignal } = {}): Promise<Room[]> => {
    const res = await api.get<{ success: boolean; rooms: Room[] }>(`/homes/${encodeURIComponent(homeId)}/rooms`, options);
    if (res.success !== true || !Array.isArray(res.rooms) || res.rooms.some(room => !room || typeof room.id !== 'string' || room.home_id !== homeId || typeof room.name !== 'string')) throw new Error('Could not load rooms. Refresh and try again.');
    return res.rooms;
  },

  // Create a new room
  createRoom: async (homeId: string, name: string): Promise<Room> => {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 100 || /[\u0000-\u001f\u007f]/.test(trimmed)) throw new Error('Enter a room name of up to 100 characters.');
    const res = await api.post<{ success: boolean; room: Room }>(`/homes/${encodeURIComponent(homeId)}/rooms`, { name: trimmed });
    if (res.success !== true || !res.room || typeof res.room.id !== 'string' || !res.room.id || res.room.home_id !== homeId || typeof res.room.name !== 'string') throw new Error('The server did not confirm the new room. Refresh before trying again.');
    return res.room;
  },

  updateRoomName: async (homeId: string, roomId: string, name: string): Promise<Room> => {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 100 || /[\u0000-\u001f\u007f]/.test(trimmed)) throw new Error('Enter a room name of up to 100 characters.');
    const res = await api.patch<{ success: boolean; room: Room }>(`/homes/${encodeURIComponent(homeId)}/rooms/${encodeURIComponent(roomId)}`, { name: trimmed });
    if (res.success !== true || !res.room || res.room.id !== roomId || res.room.home_id !== homeId || typeof res.room.name !== 'string') throw new Error('The server did not confirm the renamed room. Refresh and try again.');
    return res.room;
  },

  // Delete a room
  deleteRoom: async (homeId: string, roomId: string): Promise<boolean> => {
    const res = await api.del<{ success: boolean; deleted: { kind: 'room'; id: string } }>(`/homes/${encodeURIComponent(homeId)}/rooms/${encodeURIComponent(roomId)}`);
    if (res.success !== true || res.deleted?.kind !== 'room' || res.deleted.id !== roomId) throw new Error('The server did not confirm room deletion. Refresh before trying again.');
    return true;
  },

  // Create a shareable invitation, optionally restricted by recipient email
  createInvitation: async (homeId: string, email?: string, access?: MemberAccess) =>
    { const value=await api.post<{ success: boolean; code: string; id: string; expiresAt: string }>(`/homes/${encodeURIComponent(homeId)}/invitations`, { email, access });
      if(value?.success!==true||typeof value.code!=='string'||value.code.length!==32||!/^[A-Za-z0-9_-]{32}$/.test(value.code)||typeof value.id!=='string'||!value.id||!Number.isFinite(Date.parse(value.expiresAt)))throw new Error('The invitation was not confirmed. Refresh its list before generating another.');return value; },

  getInvitations: async (homeId: string) =>
    {const value=await api.get<{success:boolean;invitations:HomeInvitation[]}>(`/homes/${encodeURIComponent(homeId)}/invitations`);if(value?.success!==true||!Array.isArray(value.invitations))throw new Error('Could not load invitations.');return value.invitations;},

  revokeInvitation: async (homeId: string, inviteId: string) =>
    {const value=await api.del<{success:boolean}>(`/homes/${encodeURIComponent(homeId)}/invitations/${encodeURIComponent(inviteId)}`);if(value?.success!==true)throw new Error('Invitation revocation was not confirmed.');},

  getMembers: async (homeId: string) =>
    {const value=await api.get<{success:boolean;members:HomeMember[]}>(`/homes/${encodeURIComponent(homeId)}/members`);if(value?.success!==true||!Array.isArray(value.members))throw new Error('Could not load members.');return value.members;},

  updateMember: async (homeId: string, userId: string, access: MemberAccess) =>
    {const value=await api.patch<{success:boolean}>(`/homes/${encodeURIComponent(homeId)}/members/${encodeURIComponent(userId)}`, access);if(value?.success!==true)throw new Error('Member access was not confirmed.');},

  removeMember: async (homeId: string, userId: string) =>
    {const value=await api.del<{success:boolean}>(`/homes/${encodeURIComponent(homeId)}/members/${encodeURIComponent(userId)}`);if(value?.success!==true)throw new Error('Membership removal was not confirmed.');},

  joinLocation: async (code: string) =>
    {if(typeof code!=='string'||code.length!==32||!/^[A-Za-z0-9_-]{32}$/.test(code))throw new Error('Use a valid invitation code.');const value=await api.post<{success:boolean;homeId:string}>('/homes/join',{code});if(value?.success!==true||typeof value.homeId!=='string'||!value.homeId)throw new Error('Joining this home was not confirmed.');return value.homeId;},

};
