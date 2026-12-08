export function once(dispose: () => void) {
  let live = true;
  return () => {
    if (!live) return;
    live = false;
    dispose();
  };
}

export function retire(dispose: () => void) {
  try {
    dispose();
  } catch {
    // Retirement is final even when a host's cleanup fails.
  }
}
