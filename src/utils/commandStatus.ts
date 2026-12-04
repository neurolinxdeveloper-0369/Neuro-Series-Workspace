export type CommandStatus = 'sending' | 'sent' | 'reported' | 'not_sent' | 'unconfirmed';
export type DeliveryStatus = Exclude<CommandStatus, 'sending' | 'reported'>;

const labels: Record<CommandStatus, string> = {
  sending: 'Sending…', sent: 'Request sent', reported: 'Device reported', not_sent: 'Not sent', unconfirmed: 'Unconfirmed',
};
const descriptions: Record<CommandStatus, string> = {
  sending: 'Waiting for a delivery result.',
  sent: 'The request reached the broker. A device report is still needed.',
  reported: 'The device reported a matching state.',
  not_sent: 'The command was not sent.',
  unconfirmed: 'Delivery could not be confirmed. Check the device before trying again.',
};

/** A broker receipt never becomes a physical-state report. */
export function deliveryStatus(value: unknown): DeliveryStatus {
  return value === 'broker_accepted' ? 'sent' : value === 'not_sent' ? 'not_sent' : 'unconfirmed';
}
export function commandStatusLabel(status: CommandStatus): string { return labels[status]; }
export function commandStatusDescription(status: CommandStatus, context: 'delivery' | 'report' = 'delivery'): string {
  return status === 'unconfirmed' && context === 'report'
    ? 'No matching device report arrived. Check the device before trying again.' : descriptions[status];
}
/** Connection liveness is independent of command delivery and reported switch state. */
export function connectionStatusLabel(online: boolean): 'Online' | 'Offline' { return online ? 'Online' : 'Offline'; }
export function deliverySummary(counts: { sent: number; notSent: number; unconfirmed: number }): string {
  return `${counts.sent} request${counts.sent === 1 ? '' : 's'} sent, ${counts.notSent} not sent, ${counts.unconfirmed} unconfirmed.`;
}
