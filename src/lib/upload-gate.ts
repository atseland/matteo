/**
 * Process-wide limit on image uploads being read and re-encoded at once. Each one holds up to 10 MB of body plus the
 * decoded pixels in memory, so on a small server a burst of uploads could exhaust it. Up to `maxQueued` more wait
 * for a slot; anything beyond that is turned away at once.
 */
export class UploadGate {
  private active = 0;
  private waiting: Array<() => void> = [];

  constructor(
    private readonly maxActive: number,
    private readonly maxQueued: number
  ) {}

  /** A function that frees the slot, or null when the gate is full and the request should be rejected. */
  async acquire(): Promise<(() => void) | null> {
    if (this.active >= this.maxActive) {
      if (this.waiting.length >= this.maxQueued) return null;
      // The slot is handed over directly by release(), so `active` stays counted.
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.active++;
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    };
  }
}
