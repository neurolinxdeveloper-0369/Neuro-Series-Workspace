export class GatePulseError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export class GatePulseController {
  private active = new Set<string>();
  isActive(deviceId: string) { return this.active.has(deviceId); }
  constructor(private pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))) {}

  private async publish(send: (state: boolean) => Promise<void>, state: boolean) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.resolve().then(() => send(state)),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Broker confirmation timed out')), 8000); }),
      ]);
    } finally { clearTimeout(timer); }
  }

  async run(deviceId: string, prepare: () => Promise<(state: boolean) => Promise<void>>) {
    if (this.active.has(deviceId)) throw new GatePulseError('A gate pulse is already in progress.', 409);
    this.active.add(deviceId);
    try {
      const send = await prepare();
      // Arm OFF before awaiting ON's acknowledgement. This accepted pulse belongs
      // to the server and completes even if the app closes or its session ends.
      const off = this.pause(1500).then(() => this.publish(send, false));
      const result = await Promise.allSettled([this.publish(send, true), off]);
      if (result.some(item => item.status === 'rejected')) throw new GatePulseError('The gate pulse could not be fully confirmed by the broker. Check the device before retrying.', 503);
      return { pulseMs: 1500, delivery: 'broker_accepted' as const, hardwareConfirmed: false as const };
    } finally { this.active.delete(deviceId); }
  }
}
