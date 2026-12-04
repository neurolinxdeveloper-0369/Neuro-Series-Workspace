export interface OtaSelectableDevice {
  id: string; device_id: string; custom_name: string; model_code: string;
  is_online: boolean; last_seen_at?: string | null; home_name: string; room_name: string | null;
}
export function otaEligibility(device: OtaSelectableDevice | undefined, model: string, jobs: Array<{device_id:string;status:string}>, now = Date.now()): string | null {
  if (!device) return 'Device no longer appears in the current list';
  if (!model) return 'Choose the target firmware model';
  if (device.model_code !== model) return `Model mismatch: needs ${model}, device is ${device.model_code}`;
  const seen = typeof device.last_seen_at === 'string' ? Date.parse(device.last_seen_at) : NaN;
  if (!device.is_online || !Number.isFinite(seen) || now - seen > 12000 || seen - now > 5000) return 'Offline or awaiting a recent device report';
  if (jobs.some(job => job.device_id === device.id && ['queued','downloading'].includes(job.status))) return 'Another firmware update is in progress';
  return null;
}
export function otaSelectionReview(ids: string[], devices: OtaSelectableDevice[], model: string, jobs: Array<{device_id:string;status:string}>, now = Date.now()) {
  const targets = ids.map(id => { const device = devices.find(item => item.id === id); return {id,device,reason:otaEligibility(device,model,jobs,now)}; });
  const blocked = targets.filter(item => item.reason !== null);
  return {targets,blocked,eligible:targets.length-blocked.length,valid:ids.length > 0 && ids.length <= 20 && new Set(ids).size === ids.length && blocked.length === 0};
}
