/**
 * Calls `stopCompletion` on a llama.rn context without ever throwing.
 * At runtime it may return undefined (not the Promise its type declares), a Promise that rejects, or throw.
 */
export function safeStop(ctx: {stopCompletion: () => unknown} | null | undefined): void {
  if (!ctx) {
    return;
  }
  try {
    Promise.resolve(ctx.stopCompletion()).catch(() => undefined);
  } catch {
    /* nothing to stop */
  }
}
