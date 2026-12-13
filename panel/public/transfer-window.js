// Negotiated before data starts; never infer a larger receive window from load.
export const LEGACY_TRANSFER_WINDOW = 4;
export const MAX_TRANSFER_WINDOW = 16;
export const validTransferWindow = value => value === LEGACY_TRANSFER_WINDOW || value === 8 || value === MAX_TRANSFER_WINDOW;

// Advisory sender cap. Never revoke existing credits, delay ACKs or expand
// the receiver's bound. Each file starts fresh and recovers without a timer.
export function createTransferPriority(now = () => performance.now()) {
  let last = -Infinity, changed = -Infinity, level = 0;
  function current(time) {
    const age = time - last;
    if (age < 0 || age >= 8000) return 0;
    return age >= 4000 ? Math.max(0, level - 1) : level;
  }
  return {
    pressure() {
      const time = now();
      if (time - last < 350) return;
      level = current(time);
      if (time - last < 4000 && time - changed >= 1000 && level < 2) {
        level++; changed = time;
      }
      last = time;
    },
    get level() { return current(now()); },
  };
}
