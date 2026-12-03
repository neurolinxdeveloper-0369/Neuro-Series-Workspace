export type HomeResource = 'rooms' | 'devices' | 'routines';
export interface HomeCheckpoint { homeId: string | null; generation: number }
export interface HomeRequest extends HomeCheckpoint { resource: HomeResource; request: number }

export class HomeRequestScope {
  private homeId: string | null = null;
  private generation = 0;
  private requests: Record<HomeResource, number> = { rooms: 0, devices: 0, routines: 0 };

  select(homeId: string | null): boolean {
    if (homeId === this.homeId) return false;
    this.homeId = homeId; this.generation++;
    return true;
  }
  checkpoint(): HomeCheckpoint { return { homeId: this.homeId, generation: this.generation }; }
  matches(checkpoint: HomeCheckpoint): boolean { return checkpoint.homeId === this.homeId && checkpoint.generation === this.generation; }
  begin(resource: HomeResource, homeId: string): HomeRequest | null {
    if (this.homeId !== homeId) return null;
    return { ...this.checkpoint(), resource, request: ++this.requests[resource] };
  }
  accepts(request: HomeRequest): boolean { return this.matches(request) && request.request === this.requests[request.resource]; }
  invalidate(resource: HomeResource): void { this.requests[resource]++; }
}
