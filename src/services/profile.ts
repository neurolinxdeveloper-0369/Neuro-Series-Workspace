import { api } from './api';
import { authStorage, type UserProfile } from './auth';
import { sessionStore } from './sessionStore';

export function profileName(value: string): string {
  const name = value.trim();
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) throw new Error('Enter a name of 1–80 characters without line breaks.');
  return name;
}

export const profileApi = {
  async updateName(value: string): Promise<UserProfile> {
    const name = profileName(value);
    const identity = authStorage.getSessionIdentity(), account = authStorage.getAccountId();
    if (!account || !authStorage.isCurrentSession(identity)) throw new Error('Sign in again before updating your profile.');
    const result = await api.patch<{ success: boolean; user: UserProfile }>('/auth/me', { fullName: name });
    if (!authStorage.isCurrentSession(identity)) throw new Error('Your session changed. Reopen account settings.');
    const user = result?.user;
    if (result?.success !== true || !user || user.id !== account || user.full_name !== name
      || ['email', 'phone_number', 'avatar_url'].some(key => user[key as keyof UserProfile] !== null && typeof user[key as keyof UserProfile] !== 'string')) {
      throw new Error('The server did not confirm your updated profile. Reload before trying again.');
    }
    if (!sessionStore.updateProfile(user, identity)) throw new Error('Your session changed. Reopen account settings.');
    return user;
  },
};
