// Fixed operation names and numeric outcomes only. Never log request bodies,
// tokens, owner IDs, contact details or location fixes.
export function dispatchLog(level, event, fields = {}) {
  console[level](JSON.stringify({ time: new Date().toISOString(), level, event, ...fields }));
}

const counters = new Map();
const limits = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000];
export function observe(operation, outcome, started) {
  const key = operation + '.' + outcome;
  let counts = counters.get(key);
  if (!counts) {
    counts = Array(limits.length + 1).fill(0);
    counters.set(key, counts);
  }
  const index = limits.findIndex((limit) => performance.now() - started <= limit);
  counts[index < 0 ? limits.length : index]++;
}

export function flushMetrics() {
  if (!counters.size) return;
  dispatchLog('info', 'dispatch.latency', {
    bucketUpperMs: [...limits, 'overflow'], counts: Object.fromEntries(counters),
    rssBytes: process.memoryUsage.rss(),
  });
  counters.clear();
}

export function startMetrics() {
  const timer = setInterval(flushMetrics, 60000).unref();
  return () => { clearInterval(timer); flushMetrics(); };
}
