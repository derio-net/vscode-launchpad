const claudeSessionScanner = require('./claudeSessionScanner');
const { createHerdrSessionScanner } = require('./herdrSessionScanner');
const { createHerdrCoreSessionScanner } = require('./herdrCoreSessionScanner');
const { normalizeAgentKind } = require('./herdrCli');

const herdrSessionScanner = createHerdrSessionScanner();
const coreSessionScanner = createHerdrCoreSessionScanner();

const normalizeHerdrState = (status) => {
  if (status === 'blocked') return 'waiting';
  return ['working', 'idle', 'done', 'error'].includes(status) ? status : 'unknown';
};

const getNativeReference = (record, agent) => {
  const ref = record?.agent_session;
  if (!ref || typeof ref !== 'object' || typeof ref.value !== 'string' || !ref.value) return null;
  const refAgent = normalizeAgentKind(ref.agent);
  if (refAgent && refAgent !== agent) return null;
  return {
    source: typeof ref.source === 'string' ? ref.source : '',
    kind: typeof ref.kind === 'string' ? ref.kind : 'id',
    value: ref.value,
  };
};

const makeSessionId = (hostId, agent, ref) => JSON.stringify([
  hostId,
  agent,
  ref.source,
  ref.kind,
  ref.value,
]);

const normalizeHerdrRecord = (record, source) => {
  if (!record || typeof record !== 'object') return null;
  const agent = normalizeAgentKind(record.agent);
  const state = record.agent_status;
  const cwd = record.foreground_cwd || record.cwd;
  const paneId = record.pane_id;
  if (!agent || typeof state !== 'string' || typeof cwd !== 'string' || !cwd) return null;

  const nativeRef = getNativeReference(record, agent);
  let ref = nativeRef;
  if (!ref && record.terminalId) {
    ref = { source: 'herdr-core', kind: 'terminal', value: record.terminalId };
  } else if (!ref && typeof paneId === 'string' && paneId) {
    ref = { source: 'herdr-pane', kind: 'pane', value: paneId };
  }
  if (!ref) return null;

  const hostId = source.hostId;
  const id = makeSessionId(hostId, agent, ref);
  return {
    id,
    sessionId: nativeRef?.kind === 'id' ? nativeRef.value : id,
    agent,
    source: source.provider || 'herdr',
    sourceHostId: hostId,
    sourceHostLabel: source.hostLabel,
    sourceHostTarget: source.target || null,
    cwd,
    state: normalizeHerdrState(state),
    herdrStatus: state,
    herdrSessionRef: nativeRef,
    paneId: typeof paneId === 'string' ? paneId : null,
    pid: null,
    processId: hostId === 'local' && Number.isInteger(record.processId) ? record.processId : null,
    startedAt: null,
    entrypoint: null,
  };
};

const normalizeHerdrSources = (sources = []) => sources.flatMap((source) => {
  const agents = source?.snapshot?.agents;
  if (!Array.isArray(agents)) return [];
  return agents
    .map(agent => normalizeHerdrRecord(agent, source))
    .filter(Boolean);
});

const normalizeLocalClaudeSession = (session) => ({
  ...session,
  id: makeSessionId('local', 'claude', {
    source: 'claude-local', kind: 'id', value: String(session.sessionId),
  }),
  agent: 'claude',
  source: 'claude-hooks',
  sourceHostId: 'local',
  sourceHostLabel: 'Local',
  herdrStatus: null,
});

// A hook record and a terminal record are one session only when they name the same local Claude
// session ID or the same live process. Folder paths alone never merge.
const mergeSessionSources = (localSessions = [], herdrSessions = []) => {
  const localBySessionId = new Map(localSessions.map((session) => [String(session.sessionId), session]));
  const localByPid = new Map(localSessions.filter(session => Number.isInteger(session.pid))
    .map(session => [session.pid, session]));
  const mergedLocalIds = new Set();

  const merged = herdrSessions.map(({ processId, ...herdrSession }) => {
    if (herdrSession.agent !== 'claude' || herdrSession.sourceHostId !== 'local') return herdrSession;
    const nativeSessionId = herdrSession.herdrSessionRef?.kind === 'id'
      ? herdrSession.herdrSessionRef.value
      : null;
    const localSession = (nativeSessionId && localBySessionId.get(nativeSessionId))
      || (processId != null && localByPid.get(processId));
    const localSessionId = localSession && String(localSession.sessionId);
    if (!localSession || mergedLocalIds.has(localSessionId)) return herdrSession;

    mergedLocalIds.add(localSessionId);
    return {
      ...herdrSession,
      ...localSession,
      id: makeSessionId('local', 'claude', {
        source: 'claude-local', kind: 'id', value: localSessionId,
      }),
      agent: 'claude',
      source: `local+${herdrSession.source}`,
      sourceHostId: 'local',
      sourceHostLabel: 'Local',
      herdrStatus: herdrSession.herdrStatus,
    };
  });

  for (const localSession of localSessions) {
    if (!mergedLocalIds.has(String(localSession.sessionId))) {
      merged.push(normalizeLocalClaudeSession(localSession));
    }
  }

  return merged;
};

const createAgentSessionService = ({
  claudeScanner = claudeSessionScanner,
  herdrScanner = herdrSessionScanner,
  coreScanner = coreSessionScanner,
} = {}) => {
  const getAgentSessions = () => {
    const claudeData = claudeScanner.getSessions() || { hookConfigured: false, sessions: [] };
    const herdrData = herdrScanner.getSnapshot();
    const coreData = coreScanner.getSnapshot();
    const herdrSessions = normalizeHerdrSources(herdrData.sessions);
    herdrSessions.push(...normalizeHerdrSources(coreData.sessions));
    const localSessions = (claudeData.sessions || []).map(normalizeLocalClaudeSession);
    const sessions = mergeSessionSources(localSessions, herdrSessions);
    return {
      hookConfigured: Boolean(claudeData.hookConfigured),
      sessions,
      sources: [...herdrData.sources, ...coreData.sources],
    };
  };

  const getClaudeSessions = () => {
    const all = getAgentSessions();
    return { hookConfigured: all.hookConfigured, sessions: all.sessions.filter(session => session.agent === 'claude') };
  };

  return {
    initialize: () => {
      const stopHerdr = herdrScanner.initialize();
      const stopCore = coreScanner.initialize();
      return () => { stopHerdr(); stopCore(); };
    },
    getAgentSessions,
    getClaudeSessions,
  };
};

const service = createAgentSessionService();

module.exports = {
  ...service,
  createAgentSessionService,
  normalizeHerdrState,
  normalizeHerdrRecord,
  normalizeHerdrSources,
  normalizeLocalClaudeSession,
  mergeSessionSources,
};
