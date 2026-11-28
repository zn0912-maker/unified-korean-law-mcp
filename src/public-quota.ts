/** One budget per gateway process; record attempts before awaiting the remote. */
export class PublicCommunityQuota {
  private attempts: number[] = [];
  private blockedUntil = 0;

  constructor(private readonly minute: number, private readonly day: number) {}

  defer(seconds: number, now = Date.now()): void {
    this.blockedUntil = Math.max(this.blockedUntil, now + seconds * 1000);
  }

  take(now = Date.now()): number {
    this.attempts = this.attempts.filter(time => time > now - 86400000);
    const minuteStart = this.attempts.at(-this.minute);
    const dayStart = this.attempts.at(-this.day);
    const next = Math.max(this.blockedUntil, (minuteStart ?? -Infinity) + 60000,
      (dayStart ?? -Infinity) + 86400000);
    if (next > now) return Math.ceil((next - now) / 1000);
    this.attempts.push(now);
    return 0;
  }
}
