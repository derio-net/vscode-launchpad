const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);
const DEFAULT_SCAN_INTERVAL = Number.parseInt(process.env.HERDR_SCAN_INTERVAL, 10) || 10000;
const DEFAULT_SOURCE_TIMEOUT = Number.parseInt(process.env.HERDR_SOURCE_TIMEOUT, 10) || 10000;

const normalizeAgentKind = (value) => {
  if (typeof value !== 'string') return null;
  const normalized = value.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (normalized === 'claude' || normalized === 'claudecode') return 'claude';
  if (normalized === 'opencode') return 'opencode';
  return null;
};

const safeErrorCode = (error) => {
  if (typeof error?.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code)) return error.code;
  return 'HERDR_ERROR';
};

const mapWithLimit = async (values, limit, mapper) => {
  const output = new Array(values.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, values.length) }, async () => {
    while (next < values.length) {
      const index = next++;
      output[index] = await mapper(values[index], index);
    }
  });
  await Promise.all(workers);
  return output;
};

// A slow machine must not block publication of the other CLI's snapshot.
const createCliScanner = ({
  executable, run = execFileAsync, scanInterval = DEFAULT_SCAN_INTERVAL,
  sourceTimeout = DEFAULT_SOURCE_TIMEOUT, maxBuffer = 5 * 1024 * 1024,
}, scan) => {
  let cache = { sessions: [], sources: [] };
  let inFlight = null;
  let timer = null;

  const commandJson = async (args, source) => {
    let stdout;
    try {
      ({ stdout } = await run(executable, args, { encoding: 'utf8', timeout: sourceTimeout, maxBuffer }));
    } catch (error) {
      // Herdr reports API errors as JSON on stderr; a stopped server is not a failure.
      let reported;
      try { reported = JSON.parse(error.stderr).error?.code; } catch { /* not a Herdr API error */ }
      if (reported === 'server_not_running') error.code = 'SERVER_STOPPED';
      throw error;
    }
    try {
      return JSON.parse(stdout);
    } catch {
      throw Object.assign(new Error(`Invalid JSON for ${source}`), { code: 'INVALID_JSON' });
    }
  };

  const refresh = () => {
    if (!inFlight) {
      inFlight = scan(commandJson).then(snapshot => {
        cache = snapshot;
        return cache;
      }).finally(() => { inFlight = null; });
    }
    return inFlight;
  };

  const stop = () => {
    clearInterval(timer);
    timer = null;
  };
  const initialize = () => {
    if (!timer) {
      const poll = () => refresh().catch(error => console.error('Session scan failed:', safeErrorCode(error)));
      poll();
      timer = setInterval(poll, scanInterval);
    }
    return stop;
  };

  return { initialize, refresh, getSnapshot: () => cache };
};

module.exports = { createCliScanner, mapWithLimit, normalizeAgentKind, safeErrorCode };
