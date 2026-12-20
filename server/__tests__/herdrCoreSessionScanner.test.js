const { createHerdrCoreSessionScanner } = require('../herdrCoreSessionScanner');
const { createHerdrSessionScanner } = require('../herdrSessionScanner');
const { createAgentSessionService } = require('../agentSessionService');

const terminal = (address, agent = 'claude') => ({ address, agent, state: 'live', status: 'working', cwd: '/launch' });
const detail = (app, state) => ({
  state: 'live', status: { app, state }, cwd: '/launch', foreground: { cwd: '/project', pid: 4321 }, pid: 99,
});
const replies = () => ({
  'server status --json': { core: { id: 'local-core' } },
  'ls --json': {
    machines: [{ name: 'lab', state: 'connected' }, { name: 'offline', state: 'needs_login' }],
    terminals: [terminal('t1'), terminal('lab/t1'), terminal('lab/t1b', 'OpenCode'),
      terminal('offline/t2'), terminal('t3', 'zsh'), { ...terminal('t4'), state: 'finished' }],
  },
  'machine ls --json': { machines: [{ name: 'lab', target: 'dev@build', via: false }] },
  'get t1 --json': detail('Claude Code', 'working'),
  'get lab/t1 --json': detail('claude', 'blocked'),
  'get lab/t1b --json': { ...detail('opencode', 'error'), foreground: null },
});

const createDiscovery = (core, legacy) => {
  const run = jest.fn(async (executable, args) => {
    const commands = executable === '/bin/hc' ? core : legacy;
    if (!commands) throw Object.assign(new Error('not installed'), { code: 'ENOENT' });
    const payload = commands[args.join(' ')];
    if (payload instanceof Error) throw payload;
    if (!payload) throw new Error('unexpected command');
    return { stdout: JSON.stringify(payload) };
  });
  const coreScanner = createHerdrCoreSessionScanner({ executable: '/bin/hc', run });
  const herdrScanner = createHerdrSessionScanner({ executable: '/bin/herdr', run });
  const service = createAgentSessionService({
    claudeScanner: { getSessions: () => ({ hookConfigured: false, sessions: [] }) },
    coreScanner, herdrScanner,
  });
  const refresh = async () => {
    await Promise.all([coreScanner.refresh(), herdrScanner.refresh()]);
    return service.getAgentSessions();
  };
  return { refresh, service, run };
};

const legacyReplies = {
  'machine list --json': [],
  'api snapshot': { agents: [{ agent: 'claude', agent_status: 'idle', cwd: '/project', pane_id: 't1' }] },
};

describe('Herdr Core discovery', () => {
  it('uses active folders and host-scoped IDs with only Core installed, ignoring shells and disconnected machines', async () => {
    const { refresh, service, run } = createDiscovery(replies());
    const { sessions, sources } = await refresh();
    expect(sessions).toHaveLength(3);
    expect(new Set(sessions.map(session => session.id)).size).toBe(3);
    expect(sessions).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: 'herdr-core', agent: 'claude', sourceHostId: 'local', cwd: '/project', state: 'working' }),
      expect.objectContaining({ sourceHostId: 'hc:lab', sourceHostTarget: 'dev@build', agent: 'claude', state: 'waiting', herdrStatus: 'blocked', pid: null }),
      expect.objectContaining({ sourceHostLabel: 'lab', agent: 'opencode', cwd: '/launch', state: 'error' }),
    ]));
    expect(service.getClaudeSessions()).toMatchObject({ hookConfigured: false, sessions: [{ agent: 'claude' }, { agent: 'claude' }] });
    expect(sessions.every(session => session.pid === null && !('processId' in session))).toBe(true);
    expect(sources).toContainEqual(expect.objectContaining({ id: 'hc:offline', available: false, errorCode: 'NEEDS_LOGIN' }));
    expect(run.mock.calls.filter(([exe]) => exe === '/bin/hc').map(([, args]) => args.join(' '))).toEqual(Object.keys(replies()));
  });

  it('keeps same-folder pane and terminal identities distinct and drops stale data on a failed scan', async () => {
    const core = replies();
    const { refresh } = createDiscovery(core, legacyReplies);
    const { sessions } = await refresh();
    const local = sessions.filter(session => session.sourceHostId === 'local');
    expect(local.map(session => session.source)).toEqual(['herdr', 'herdr-core']);
    expect(local[0].id).not.toEqual(local[1].id);
    core['ls --json'] = { malformed: true };
    expect((await refresh()).sessions).toEqual([local[0]]);
  });

  it('shows one local session when hooks and Core report the same Claude process', async () => {
    const run = jest.fn(async (_executable, args) => ({ stdout: JSON.stringify(replies()[args.join(' ')]) }));
    const coreScanner = createHerdrCoreSessionScanner({ run });
    await coreScanner.refresh();
    const merged = createAgentSessionService({
      claudeScanner: { getSessions: () => ({ hookConfigured: true, sessions: [
        { sessionId: 'hook-id', cwd: '/project', pid: 4321, state: 'waiting', entrypoint: 'cli' },
      ] }) },
      coreScanner,
      herdrScanner: { getSnapshot: () => ({ sessions: [], sources: [] }) },
    }).getClaudeSessions().sessions;
    // lab/t1 has the same foreground PID on another machine: it is not this process.
    expect(merged.map(session => [session.source, session.sourceHostId, session.sessionId])).toEqual([
      ['local+herdr-core', 'local', 'hook-id'],
      ['herdr-core', 'hc:lab', expect.any(String)],
    ]);
    expect(merged[0]).toMatchObject({ state: 'waiting', herdrStatus: 'working', pid: 4321 });
  });

  it.each([undefined, { 'server status --json': { running: false } }])('leaves legacy discovery intact without waking a missing or stopped Core (%j)', async core => {
    const { refresh, run } = createDiscovery(core, legacyReplies);
    const { sessions, sources } = await refresh();
    expect(sessions).toMatchObject([{ source: 'herdr', state: 'idle' }]);
    expect(sources).toContainEqual(expect.objectContaining({ provider: 'herdr-core', available: false }));
    expect(run.mock.calls.filter(([exe]) => exe === '/bin/hc').map(([, args]) => args)).toEqual([['server', 'status', '--json']]);
  });

  it('isolates timeouts, drops changed agents and never publishes via commands as host targets', async () => {
    const core = replies();
    core['machine ls --json'].machines = [{ name: 'lab', via: true, target: 'custom transport' }];
    core['get lab/t1 --json'] = Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
    core['get t1 --json'] = detail('omp', 'working');
    const result = await createDiscovery(core).refresh();
    expect(result.sessions).toMatchObject([{ agent: 'opencode', sourceHostTarget: null }]);
    expect(result.sources).toContainEqual(expect.objectContaining({ id: 'hc:lab', errorCode: 'ETIMEDOUT', target: null }));
  });

  it('shows an agent that reports no status as unknown only while it is still the foreground program', async () => {
    const core = replies();
    const statusless = name => ({ ...detail(), status: null, foreground: { cwd: '/project', name, pid: 7 } });
    core['get lab/t1 --json'] = statusless('claude');
    core['get lab/t1b --json'] = statusless('zsh');
    const { sessions } = await createDiscovery(core).refresh();
    expect(sessions.filter(session => session.sourceHostId === 'hc:lab'))
      .toMatchObject([{ agent: 'claude', state: 'unknown', cwd: '/project', pid: null }]);
  });

  it('keeps remote agents unmatched when the catalog fails and rejects process-control states', async () => {
    const core = replies();
    core['machine ls --json'] = new Error('offline');
    core['get lab/t1 --json'] = detail('claude', 'zombie');
    core['get t1 --json'] = { state: 'finished' };
    const result = await createDiscovery(core).refresh();
    expect(result.sessions).toHaveLength(2);
    expect(result.sessions).toContainEqual(expect.objectContaining({ sourceHostId: 'hc:lab', sourceHostTarget: null, state: 'unknown', pid: null }));
    expect(result.sources).toContainEqual(expect.objectContaining({ kind: 'catalog', provider: 'herdr-core', available: false }));
  });
});
