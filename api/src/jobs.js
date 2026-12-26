// A counter of how many indexing jobs may run at once. Indexing is slow and uses the embedding
// quota, so the server runs only a few at a time and tells everyone else to try again.
export function createSlots(max = 1) {
  let used = 0;
  return {
    tryAcquire() {
      if (used >= max) return false;
      used++;
      return true;
    },
    release() {
      used = Math.max(0, used - 1);
    },
    get used() {
      return used;
    },
  };
}
