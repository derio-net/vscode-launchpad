const { createCliScanner, mapWithLimit, normalizeAgentKind, safeErrorCode } = require('./herdrCli');

const sourceStatus = (id, label, kind, target, errorCode = null) => ({
  provider: 'herdr-core', id, label, kind, target, available: !errorCode, errorCode,
});

const scanCore = async (commandJson) => {
  const local = sourceStatus('local', 'Local', 'local', null);
  const sources = [local];
  let list;
  try {
    // Ordinary hc commands can start a stopped core. Status is a non-starting probe.
    const status = await commandJson(['server', 'status', '--json'], 'Core status');
    if (!status?.core?.id) {
      return { sessions: [], sources: [{ ...local, available: false, errorCode: 'SERVER_STOPPED' }] };
    }
    list = await commandJson(['ls', '--json'], 'Core terminals');
    if (!Array.isArray(list?.terminals) || !Array.isArray(list.machines)) {
      return { sessions: [], sources: [{ ...local, available: false, errorCode: 'INVALID_SNAPSHOT' }] };
    }
  } catch (error) {
    return { sessions: [], sources: [{ ...local, available: false, errorCode: safeErrorCode(error) }] };
  }

  // ls has machine names and connection states, but not SSH targets.
  const targets = new Map();
  if (list.machines.length) {
    try {
      const profiles = await commandJson(['machine', 'ls', '--json'], 'Core machines');
      if (!Array.isArray(profiles?.machines)) {
        throw Object.assign(new Error('Invalid Core profiles'), { code: 'INVALID_MACHINE_LIST' });
      }
      for (const profile of profiles.machines) {
        // A via target is an arbitrary command, not an SSH authority.
        if (profile?.via === false && typeof profile.target === 'string') {
          targets.set(profile.name, profile.target);
        }
      }
    } catch (error) {
      sources.push(sourceStatus('hc:catalog', 'Machine profiles', 'catalog', null, safeErrorCode(error)));
    }
  }

  const connected = new Map();
  for (const machine of list.machines) {
    if (typeof machine?.name !== 'string' || !machine.name) continue;
    const { name, state } = machine;
    const error = state === 'connected' ? null : state === 'needs_login' ? 'NEEDS_LOGIN' : 'UNREACHABLE';
    const source = sourceStatus(`hc:${name}`, name, 'remote', targets.get(name) || null, error);
    sources.push(source);
    if (!error) connected.set(name, source);
  }

  const candidates = [];
  for (const row of list.terminals) {
    if (row?.state !== 'live' || typeof row.address !== 'string') continue;
    const agent = normalizeAgentKind(row.agent);
    if (!agent) continue;
    const match = /^(?:([^/]+)\/)?(t[a-z0-9]+)$/.exec(row.address);
    if (!match || row.address.startsWith('-')) continue;
    const source = match[1] ? connected.get(match[1]) : local;
    if (source) candidates.push({ address: row.address, agent, source });
  }

  const records = await mapWithLimit(candidates, 4, async ({ address, agent, source }) => {
    let detail;
    try {
      detail = await commandJson(['get', address, '--json'], 'Core terminal');
    } catch (error) {
      source.available = false;
      source.errorCode = safeErrorCode(error);
      return;
    }
    // The program may have changed or exited since ls. Never retain argv. A foreground PID is
    // kept only on this machine, where it can identify a hook-reported Claude process.
    if (detail?.state !== 'live') return;
    const state = typeof detail.status?.state === 'string' && detail.status.state ? detail.status.state : null;
    // An agent that reports no status stays visible (as unknown) only while it is still the
    // foreground program; otherwise it has changed since ls.
    const app = state ? detail.status.app : detail.foreground?.name;
    if ((app || !state) && normalizeAgentKind(app) !== agent) return;
    const cwd = detail.foreground?.cwd || detail.cwd;
    if (typeof cwd !== 'string' || !cwd) return;
    const processId = source === local && Number.isInteger(detail.foreground?.pid) ? detail.foreground.pid : null;
    return { agent, agent_status: state || 'unknown', cwd, terminalId: address, processId };
  });

  // Preserve list order even when remote requests complete out of order.
  const sessions = [];
  const bySource = new Map();
  records.forEach((record, index) => {
    if (!record) return;
    const { source } = candidates[index];
    let agents = bySource.get(source);
    if (!agents) {
      agents = [];
      bySource.set(source, agents);
      sessions.push({
        provider: source.provider, hostId: source.id, hostLabel: source.label,
        target: source.target, snapshot: { agents },
      });
    }
    agents.push(record);
  });
  return { sessions, sources };
};

const createHerdrCoreSessionScanner = ({ executable = process.env.HERDR_CORE_CLI_PATH || 'hc', ...options } = {}) =>
  createCliScanner({ ...options, executable }, scanCore);

module.exports = { createHerdrCoreSessionScanner };
