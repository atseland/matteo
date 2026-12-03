/**
 * Run an async task one at a time, so an older response can't land on top of a newer one. Calls made while it runs
 * become one more run afterwards (with the newest task), and their promise resolves when that one is done.
 */
export function createSerial() {
  let running: Promise<void> | null = null;
  let next: (() => Promise<void>) | null = null;

  async function drain() {
    try {
      while (next) {
        const task = next;
        next = null;
        // A failed run must not stop the ones waiting behind it.
        await task().catch((error) => console.error(error));
      }
    } finally {
      running = null;
    }
  }

  return (task: () => Promise<void>): Promise<void> => {
    next = task;
    running ??= drain();
    return running;
  };
}
