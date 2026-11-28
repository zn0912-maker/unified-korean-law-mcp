import { createHmac, randomBytes } from 'node:crypto';

const secret = process.env.CACHE_HMAC_SECRET || randomBytes(32).toString('hex');

export function credentialPartition(key?: string): string {
  if (!key) return 'anonymous';
  return createHmac('sha256', secret).update(key).digest('hex');
}

export class TtlCache<T> {
  private readonly values = new Map<string, { value: T; expires: number }>();
  private readonly pending = new Map<string, Promise<T>>();

  constructor(private readonly ttlMs: number, private readonly maxEntries = 64) {}

  get(key: string): T | undefined {
    const cached = this.values.get(key);
    if (!cached) return undefined;
    if (cached.expires <= Date.now()) {
      this.values.delete(key);
      return undefined;
    }
    this.values.delete(key);
    this.values.set(key, cached);
    return cached.value;
  }

  async getOrLoad(key: string, loader: () => Promise<T>): Promise<T> {
    const existing = this.get(key);
    if (existing !== undefined) return existing;
    const inProgress = this.pending.get(key);
    if (inProgress) return inProgress;
    const work = loader().then(value => {
      this.values.delete(key);
      this.values.set(key, { value, expires: Date.now() + this.ttlMs });
      while (this.values.size > this.maxEntries) {
        this.values.delete(this.values.keys().next().value!);
      }
      return value;
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, work);
    return work;
  }

  clear(): void {
    this.values.clear();
  }
}
