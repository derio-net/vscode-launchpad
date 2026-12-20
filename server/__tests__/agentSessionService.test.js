const {
  createAgentSessionService,
  normalizeHerdrRecord,
} = require('../agentSessionService');
const { normalizeAgentKind } = require('../herdrCli');

const herdrSource = (hostId, agents, extra = {}) => ({
  hostId,
  hostLabel: hostId === 'local' ? 'Local' : 'Build host',
  kind: hostId === 'local' ? 'local' : 'remote',
  target: hostId === 'local' ? null : 'build',
  snapshot: { agents },
  ...extra,
});

const herdrAgent = (overrides = {}) => ({
  agent: 'claude',
  agent_status: 'working',
  cwd: '/workspace/project',
  foreground_cwd: null,
  pane_id: 'w1:p1',
  agent_session: {
    source: 'official-claude',
    agent: 'claude',
    kind: 'id',
    value: 'session-1',
  },
  ...overrides,
});

const createService = ({ hookConfigured = false, localSessions = [], sources = [] } = {}) => {
  const claudeScanner = {
    getSessions: jest.fn().mockReturnValue({ hookConfigured, sessions: localSessions }),
  };
  const herdrScanner = {
    initialize: jest.fn(),
    getSnapshot: jest.fn().mockReturnValue({ sessions: sources, sources: [{ id: 'local', available: true }] }),
  };
  return {
    service: createAgentSessionService({ claudeScanner, herdrScanner }),
    claudeScanner,
    herdrScanner,
  };
};

describe('agentSessionService normalization', () => {
  it.each([
    ['claude', 'claude'],
    ['claude-code', 'claude'],
    ['OpenCode', 'opencode'],
    ['codex', null],
    [null, null],
  ])('normalizes agent kind %s', (input, expected) => {
    expect(normalizeAgentKind(input)).toBe(expected);
  });

  it('uses foreground cwd, maps blocked to waiting, and preserves raw Herdr status and host identity', () => {
    const result = normalizeHerdrRecord(herdrAgent({
      agent_status: 'blocked',
      cwd: '/pane/root',
      foreground_cwd: '/workspace/project/subdir',
    }), herdrSource('remote-1', []));

    expect(result).toMatchObject({
      agent: 'claude',
      sourceHostId: 'remote-1',
      sourceHostLabel: 'Build host',
      sourceHostTarget: 'build',
      cwd: '/workspace/project/subdir',
      state: 'waiting',
      herdrStatus: 'blocked',
      sessionId: 'session-1',
      pid: null,
    });
  });

  it('skips unsupported agents and records without a usable cwd or status', () => {
    const source = herdrSource('local', []);
    expect(normalizeHerdrRecord(herdrAgent({ agent: 'codex' }), source)).toBeNull();
    expect(normalizeHerdrRecord(herdrAgent({ cwd: null, foreground_cwd: null }), source)).toBeNull();
    expect(normalizeHerdrRecord(herdrAgent({ agent_status: null }), source)).toBeNull();
  });
});

describe('agentSessionService', () => {
  it('returns Claude and OpenCode sessions from local and remote hosts with host-scoped IDs', () => {
    const { service } = createService({
      sources: [
        herdrSource('local', [herdrAgent()]),
        herdrSource('machine-1', [herdrAgent({ agent: 'opencode' })]),
        herdrSource('machine-2', [herdrAgent({ agent: 'opencode' })]),
      ],
    });

    const result = service.getAgentSessions();

    expect(result.hookConfigured).toBe(false);
    expect(result.sessions.map(session => [session.agent, session.sourceHostId])).toEqual([
      ['claude', 'local'],
      ['opencode', 'machine-1'],
      ['opencode', 'machine-2'],
    ]);
    expect(new Set(result.sessions.map(session => session.id)).size).toBe(3);
    expect(result.sources).toEqual([{ id: 'local', available: true }]);
  });

  it('merges a Herdr Claude record with a local hook record only on exact session ID', () => {
    const { service } = createService({
      hookConfigured: true,
      localSessions: [{ sessionId: 'session-1', cwd: '/workspace/project', pid: 4321, state: 'working' }],
      sources: [herdrSource('local', [herdrAgent()])],
    });

    const result = service.getAgentSessions();

    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0]).toMatchObject({
      source: 'local+herdr',
      sessionId: 'session-1',
      pid: 4321,
      state: 'working',
      herdrStatus: 'working',
    });
  });

  it('merges a local Core Claude terminal with its hook session by process, never a remote one', () => {
    const core = (hostId, overrides = {}) => herdrSource(hostId, [herdrAgent({
      agent_session: null, pane_id: null, terminalId: 't4', processId: 4321, agent_status: 'idle', ...overrides,
    })], { provider: 'herdr-core' });
    const { service } = createService({
      hookConfigured: true,
      localSessions: [{ sessionId: 'session-1', cwd: '/workspace/project', pid: 4321, state: 'working', entrypoint: 'cli' }],
      sources: [core('local'), core('local', { terminalId: 't5' }), core('hc:lab'), core('local', { terminalId: 't6', processId: 9 })],
    });

    const sessions = service.getAgentSessions().sessions;

    expect(sessions).toHaveLength(4);
    expect(sessions[0]).toMatchObject({
      source: 'local+herdr-core', sessionId: 'session-1', pid: 4321, state: 'working', herdrStatus: 'idle', sourceHostId: 'local',
    });
    expect(sessions.slice(1).map(session => [session.source, session.sourceHostId, session.pid]))
      .toEqual([['herdr-core', 'local', null], ['herdr-core', 'hc:lab', null], ['herdr-core', 'local', null]]);
    expect(sessions.every(session => !('processId' in session))).toBe(true);
  });

  it('does not merge local sessions based on folder path alone', () => {
    const { service } = createService({
      hookConfigured: true,
      localSessions: [{ sessionId: 'different-id', cwd: '/workspace/project', pid: 4321, state: 'idle' }],
      sources: [herdrSource('local', [herdrAgent()])],
    });

    expect(service.getAgentSessions().sessions).toHaveLength(2);
  });

  it('returns Herdr Claude sessions when local hooks are not configured and filters OpenCode from legacy data', () => {
    const { service } = createService({
      sources: [herdrSource('local', [
        herdrAgent(),
        herdrAgent({ agent: 'opencode', pane_id: 'w1:p2', agent_session: null }),
      ])],
    });

    expect(service.getClaudeSessions()).toMatchObject({
      hookConfigured: false,
      sessions: [{ agent: 'claude', sourceHostId: 'local' }],
    });
    expect(service.getAgentSessions().sessions).toHaveLength(2);
  });
});
