import { AccessError } from './identity';

const WINDOW_MS = 60_000;
const REQUESTS_PER_WINDOW = 120;
const USER_FETCH_LIMIT = 8;
const TOTAL_FETCH_LIMIT = 24;

// One budget belongs to one running preview session. It is discarded on stop.
export class PreviewBudget {
  private readonly requests = new Map<string, { start: number; count: number }>();
  private readonly fetches = new Map<string, number>();
  private totalFetches = 0;

  charge(userId: string, now = Date.now()) {
    let window = this.requests.get(userId);
    if (!window || now < window.start || now - window.start >= WINDOW_MS) {
      window = { start: now, count: 0 };
      this.requests.set(userId, window);
    }
    if (window.count >= REQUESTS_PER_WINDOW) throw new AccessError('Preview request limit reached. Try again shortly.', 429);
    window.count++;
  }

  acquireFetch(userId: string): () => void {
    const active = this.fetches.get(userId) ?? 0;
    if (active >= USER_FETCH_LIMIT || this.totalFetches >= TOTAL_FETCH_LIMIT) throw new AccessError('Preview is busy. Retry shortly.', 429);
    this.fetches.set(userId, active + 1);
    this.totalFetches++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const remaining = (this.fetches.get(userId) ?? 1) - 1;
      if (remaining) this.fetches.set(userId, remaining);
      else this.fetches.delete(userId);
      this.totalFetches--;
    };
  }
}
