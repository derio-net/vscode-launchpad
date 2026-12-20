const { createHerdrSessionScanner } = require('../herdrSessionScanner');

const snapshot = (agents = []) => ({ agents });
const jsonResult = (value) => ({ stdout: JSON.stringify(value), stderr: '' });

const machineProfiles = [
  { id: 'machine-1', label: 'Build host', ssh_target: 'build', enabled: true },
  { id: 'machine-2', label: 'Disabled host', ssh_target: 'disabled', enabled: false },
];

describe('herdrSessionScanner', () => {
  it('reads local and enabled saved-machine snapshots using read-only CLI commands', async () => {
    const calls = [];
    const run = jest.fn(async (executable, args, options) => {
      calls.push({ executable, args, options });
      if (args.join(' ') === 'machine list --json') return jsonResult(machineProfiles);
      if (args.join(' ') === 'api snapshot') return jsonResult(snapshot([{ agent: 'claude' }]));
      if (args.join(' ') === '--machine machine-1 api snapshot') {
        return jsonResult({ id: 'request-1', result: { type: 'session_snapshot', snapshot: snapshot([{ agent: 'opencode' }]) } });
      }
      throw new Error(`Unexpected command: ${args.join(' ')}`);
    });
    const scanner = createHerdrSessionScanner({ executable: '/opt/herdr', run, sourceTimeout: 3210 });

    const result = await scanner.refresh();

    expect(result.sessions.map(source => [source.hostId, source.snapshot.agents[0].agent])).toEqual([
      ['local', 'claude'],
      ['machine-1', 'opencode'],
    ]);
    expect(result.sources).toEqual([
      { id: 'local', label: 'Local', kind: 'local', target: null, available: true, errorCode: null },
      { id: 'machine-1', label: 'Build host', kind: 'remote', target: 'build', available: true, errorCode: null },
    ]);
    expect(calls.map(call => call.args)).toContainEqual(['--machine', 'machine-1', 'api', 'snapshot']);
    expect(calls.map(call => call.args)).not.toContainEqual(['--machine', 'machine-2', 'api', 'snapshot']);
    expect(calls.every(call => call.executable === '/opt/herdr')).toBe(true);
    expect(calls.every(call => call.options.timeout === 3210)).toBe(true);
  });

  it('accepts an empty machine list and still scans the local Herdr server', async () => {
    const run = jest.fn(async (_executable, args) => (
      args.join(' ') === 'machine list --json' ? jsonResult([]) : jsonResult(snapshot())
    ));
    const scanner = createHerdrSessionScanner({ run });

    const result = await scanner.refresh();

    expect(result.sessions.map(source => source.hostId)).toEqual(['local']);
    expect(result.sources).toHaveLength(1);
  });

  it('keeps successful sources when one remote snapshot fails', async () => {
    const run = jest.fn(async (_executable, args) => {
      if (args.join(' ') === 'machine list --json') return jsonResult(machineProfiles.slice(0, 1));
      if (args.join(' ') === 'api snapshot') return jsonResult(snapshot([{ agent: 'claude' }]));
      const error = new Error('remote host unavailable');
      error.code = 'ETIMEDOUT';
      throw error;
    });
    const scanner = createHerdrSessionScanner({ run });

    const result = await scanner.refresh();

    expect(result.sessions.map(source => source.hostId)).toEqual(['local']);
    expect(result.sources).toContainEqual({
      id: 'machine-1', label: 'Build host', kind: 'remote', target: 'build', available: false, errorCode: 'ETIMEDOUT',
    });
  });

  it('keeps remote sessions when the local snapshot is malformed', async () => {
    const run = jest.fn(async (_executable, args) => {
      if (args.join(' ') === 'machine list --json') return jsonResult(machineProfiles.slice(0, 1));
      if (args.join(' ') === 'api snapshot') return { stdout: '{broken', stderr: '' };
      return jsonResult(snapshot([{ agent: 'opencode' }]));
    });
    const scanner = createHerdrSessionScanner({ run });

    const result = await scanner.refresh();

    expect(result.sessions.map(source => source.hostId)).toEqual(['machine-1']);
    expect(result.sources).toContainEqual({
      id: 'local', label: 'Local', kind: 'local', target: null, available: false, errorCode: 'INVALID_JSON',
    });
  });

  it('reports a missing Herdr CLI without throwing or disabling the scanner', async () => {
    const run = jest.fn(async () => {
      const error = new Error('not installed');
      error.code = 'ENOENT';
      throw error;
    });
    const scanner = createHerdrSessionScanner({ run });

    const result = await scanner.refresh();
    expect(result).toEqual({
      sessions: [],
      sources: [
        { id: 'local', label: 'Local', kind: 'local', target: null, available: false, errorCode: 'ENOENT' },
        { id: 'machine-list', label: 'Remote machine profiles', kind: 'catalog', available: false, errorCode: 'ENOENT' },
      ],
    });

    expect(result.sessions).toEqual([]);
  });

  it('reports a stopped local Herdr server distinctly from a failure', async () => {
    const run = jest.fn(async (_executable, args) => {
      if (args.join(' ') === 'machine list --json') return jsonResult([]);
      throw Object.assign(new Error('Command failed'), {
        code: 1,
        stderr: JSON.stringify({ id: 'cli:api:snapshot', error: { code: 'server_not_running', message: 'no herdr server' } }),
      });
    });

    const result = await createHerdrSessionScanner({ run }).refresh();

    expect(result).toEqual({
      sessions: [],
      sources: [{ id: 'local', label: 'Local', kind: 'local', target: null, available: false, errorCode: 'SERVER_STOPPED' }],
    });
  });

  it('reports malformed machine-list JSON as unavailable instead of treating it as no profiles', async () => {
    const run = jest.fn(async (_executable, args) => (
      args.join(' ') === 'machine list --json'
        ? { stdout: '{broken', stderr: '' }
        : jsonResult(snapshot())
    ));
    const scanner = createHerdrSessionScanner({ run });

    const result = await scanner.refresh();

    expect(result.sources).toContainEqual({
      id: 'machine-list', label: 'Remote machine profiles', kind: 'catalog', available: false, errorCode: 'INVALID_JSON',
    });
    expect(result.sessions.map(source => source.hostId)).toEqual(['local']);
  });

  it('reports an unexpected machine-list shape without discarding the local snapshot', async () => {
    const run = jest.fn(async (_executable, args) => (
      args.join(' ') === 'machine list --json'
        ? jsonResult({ unexpected: true })
        : jsonResult(snapshot())
    ));
    const scanner = createHerdrSessionScanner({ run });

    const result = await scanner.refresh();

    expect(result.sessions.map(source => source.hostId)).toEqual(['local']);
    expect(result.sources).toContainEqual({
      id: 'machine-list', label: 'Remote machine profiles', kind: 'catalog', available: false, errorCode: 'INVALID_MACHINE_LIST',
    });
  });

  it('does not overlap slow scan cycles', async () => {
    let finishMachineList;
    const run = jest.fn((_executable, args) => {
      if (args.join(' ') === 'machine list --json') {
        return new Promise(resolve => { finishMachineList = () => resolve(jsonResult([])); });
      }
      return Promise.resolve(jsonResult(snapshot()));
    });
    const scanner = createHerdrSessionScanner({ run });

    const first = scanner.refresh();
    const second = scanner.refresh();
    expect(second).toBe(first);
    finishMachineList();
    await first;
    expect(run).toHaveBeenCalledTimes(2);
  });
});
