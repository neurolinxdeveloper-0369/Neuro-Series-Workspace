import { api } from './api';

export interface AccountDeletionPreview {
  kind: 'users'; id: string; label: string; summary: string; token: string; expiresAt: string;
  impact: {label: string; count: number}[]; warnings: string[];
}
export const accountApi = {
  previewDeletion: async (userId: string): Promise<AccountDeletionPreview> => {
    const value = await api.get<AccountDeletionPreview & {success:boolean}>('/auth/me/deletion-preview');
    if (value?.success !== true || value.kind !== 'users' || value.id !== userId || typeof value.token !== 'string' || !value.token || typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt))
      || !Array.isArray(value.impact) || value.impact.some(item => typeof item.label !== 'string' || !Number.isInteger(item.count) || item.count < 0)
      || !Array.isArray(value.warnings) || value.warnings.some(item => typeof item !== 'string')) throw new Error('The server did not confirm your account deletion review.');
    return value;
  },
  deleteAccount: async (userId: string, previewToken: string, confirmation: string): Promise<void> => {
    if (confirmation !== userId || !previewToken) throw new Error('Review your account and type the complete account ID.');
    const value = await api.del<{success:boolean;deleted?:{kind:string;id:string}}>('/auth/me', {body:JSON.stringify({confirmation,previewToken})});
    if (value?.success !== true || value.deleted?.kind !== 'users' || value.deleted.id !== userId) throw new Error('The server did not confirm account deletion. Refresh before trying again.');
  },
};
