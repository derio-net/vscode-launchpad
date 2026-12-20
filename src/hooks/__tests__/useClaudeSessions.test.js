import {
  matchSessionToWorkspace,
  buildSessionWorkspaceMap,
  getWorkspaceSessionKey,
  getAggregateState,
  groupUnmatchedSessions,
  claudeFilterEmptyMessage,
} from '../useClaudeSessions';

describe('matchSessionToWorkspace', () => {
  it('matches exact paths', () => {
    expect(matchSessionToWorkspace('/Users/dev/project', '/Users/dev/project')).toBe(true);
  });

  it('matches subdirectory (worktree)', () => {
    expect(matchSessionToWorkspace('/Users/dev/project/.worktrees/feat-x', '/Users/dev/project')).toBe(true);
  });

  it('does not match unrelated paths', () => {
    expect(matchSessionToWorkspace('/Users/dev/other-project', '/Users/dev/project')).toBe(false);
  });

  it('matches when workspace is a .code-workspace file inside the CWD', () => {
    expect(matchSessionToWorkspace(
      '/Users/dev/project',
      '/Users/dev/project/project.code-workspace'
    )).toBe(true);
  });

  it('does not match partial directory name overlap', () => {
    // /Users/dev/project-v2 should NOT match /Users/dev/project
    expect(matchSessionToWorkspace('/Users/dev/project-v2', '/Users/dev/project')).toBe(false);
  });

  it('handles trailing slashes', () => {
    expect(matchSessionToWorkspace('/Users/dev/project/', '/Users/dev/project')).toBe(true);
    expect(matchSessionToWorkspace('/Users/dev/project', '/Users/dev/project/')).toBe(true);
  });

  it('returns false for empty paths', () => {
    expect(matchSessionToWorkspace('', '/Users/dev/project')).toBe(false);
    expect(matchSessionToWorkspace('/Users/dev/project', '')).toBe(false);
    expect(matchSessionToWorkspace(null, '/Users/dev/project')).toBe(false);
  });
});

describe('buildSessionWorkspaceMap', () => {
  const mockWorkspaces = [
    { path: 'file:///Users/dev/project-a', type: 'local' },
    { path: 'file:///Users/dev/project-b', type: 'local' },
  ];

  it('maps sessions to matching workspaces', () => {
    const sessions = [
      { sessionId: 's1', cwd: '/Users/dev/project-a', state: 'working' },
      { sessionId: 's2', cwd: '/Users/dev/project-b', state: 'waiting' },
    ];

    const map = buildSessionWorkspaceMap(sessions, mockWorkspaces);
    expect(map.get(getWorkspaceSessionKey(mockWorkspaces[0]))).toHaveLength(1);
    expect(map.get(getWorkspaceSessionKey(mockWorkspaces[1]))).toHaveLength(1);
  });

  it('groups multiple sessions in same workspace', () => {
    const sessions = [
      { sessionId: 's1', cwd: '/Users/dev/project-a', state: 'working' },
      { sessionId: 's2', cwd: '/Users/dev/project-a', state: 'waiting' },
    ];

    const map = buildSessionWorkspaceMap(sessions, mockWorkspaces);
    expect(map.get(getWorkspaceSessionKey(mockWorkspaces[0]))).toHaveLength(2);
  });

  it('matches sessions to file:// workspace paths', () => {
    const sessions = [
      { sessionId: 's1', cwd: '/Users/dev/project-a', state: 'working' },
    ];

    const map = buildSessionWorkspaceMap(sessions, mockWorkspaces);
    // The map key includes both source host and normalized workspace path.
    expect(map.get(getWorkspaceSessionKey(mockWorkspaces[0]))).toHaveLength(1);
  });

  it('ignores sessions with no matching workspace', () => {
    const sessions = [
      { sessionId: 's1', cwd: '/Users/dev/unknown-project', state: 'working' },
    ];

    const map = buildSessionWorkspaceMap(sessions, mockWorkspaces);
    expect(map.size).toBe(0);
  });

  it('handles empty inputs', () => {
    expect(buildSessionWorkspaceMap([], mockWorkspaces).size).toBe(0);
    expect(buildSessionWorkspaceMap([], []).size).toBe(0);
  });

  it('matches remote sessions by the saved Herdr target and keeps identical local/remote paths separate', () => {
    const sources = [{ id: 'machine-1', label: 'Build host', kind: 'remote', target: 'ssh://dev@build.example:2222' }];
    const workspaces = [
      { id: 'local', type: 'local', path: 'file:///home/dev/project' },
      { id: 'remote', type: 'ssh-remote', path: 'vscode-remote://ssh-remote%2Bdev%40build.example%3A2222/home/dev/project' },
    ];
    const sessions = [
      { id: 'local-session', sessionId: 'local-session', sourceHostId: 'local', cwd: '/home/dev/project', state: 'working' },
      { id: 'remote-session', sessionId: 'remote-session', sourceHostId: 'machine-1', cwd: '/home/dev/project', state: 'waiting' },
    ];

    const map = buildSessionWorkspaceMap(sessions, workspaces, sources);

    expect(map.get(getWorkspaceSessionKey(workspaces[0], sources)).map(s => s.id)).toEqual(['local-session']);
    expect(map.get(getWorkspaceSessionKey(workspaces[1], sources)).map(s => s.id)).toEqual(['remote-session']);
    expect(getWorkspaceSessionKey(workspaces[0], sources)).not.toBe(getWorkspaceSessionKey(workspaces[1], sources));
  });

  it('does not associate a same-path session with a workspace on another host', () => {
    const source = [{ id: 'machine-1', label: 'Build host', kind: 'remote', target: 'build' }];
    const workspace = { id: 'remote', type: 'ssh-remote', path: 'vscode-remote://ssh-remote+build/home/dev/project' };
    const session = { id: 'other-host', sessionId: 'other-host', sourceHostId: 'machine-2', cwd: '/home/dev/project', state: 'working' };

    expect(buildSessionWorkspaceMap([session], [workspace], source).size).toBe(0);
  });

  it('leaves remote sessions unmatched when the workspace host cannot be resolved', () => {
    const sources = [{ id: 'machine-1', label: 'Build host', kind: 'remote', target: 'build' }];
    const workspace = { id: 'remote', type: 'ssh-remote', path: 'vscode-remote://ssh-remote+other/home/dev/project' };
    const session = { id: 'machine-1-session', sessionId: 's1', sourceHostId: 'machine-1', sourceHostLabel: 'Build host', cwd: '/home/dev/project', state: 'working' };

    const map = buildSessionWorkspaceMap([session], [workspace], sources);
    expect(map.size).toBe(0);
    expect(groupUnmatchedSessions([session], map)[0]).toMatchObject({
      hostId: 'machine-1', hostLabel: 'Build host', cwd: '/home/dev/project',
    });
  });

  it('lists an unmatched folder once when both providers report it on the same SSH target', () => {
    const session = (id, sourceHostId, sourceHostTarget) => ({
      id, sourceHostId, sourceHostTarget, sourceHostLabel: 'build', cwd: '/tmp/scratch', state: 'idle', agent: 'opencode',
    });
    const groups = groupUnmatchedSessions([
      session('a', 'm1', 'dev@build'), session('b', 'hc:build', 'dev@build'), session('c', 'hc:admin', 'admin@build'),
    ], new Map());
    expect(groups.map(group => group.sessions.map(s => s.id))).toEqual([['a', 'b'], ['c']]);
  });

  it('matches both providers on a shared SSH target but not two accounts on the same host', () => {
    const workspace = { type: 'ssh-remote', path: 'vscode-remote://ssh-remote+build/srv/project' };
    const sources = [
      { id: 'm1', kind: 'remote', target: 'dev@build' },
      { id: 'hc:lab', provider: 'herdr-core', kind: 'remote', target: 'dev@build' },
    ];
    const sessions = sources.map(({ id }) => ({ id, sourceHostId: id, cwd: '/srv/project', state: 'error' }));
    const rows = buildSessionWorkspaceMap(sessions, [workspace], sources);
    expect(rows.get(getWorkspaceSessionKey(workspace, sources))).toEqual(sessions);
    sources[1].target = 'admin@build';
    const ambiguous = buildSessionWorkspaceMap(sessions, [workspace], sources);
    expect(ambiguous.size).toBe(0);
    expect(groupUnmatchedSessions(sessions, ambiguous).map(group => group.counts.error)).toEqual([1, 1]);
  });

  it('does not resolve a workspace host when multiple saved profiles share the target', () => {
    const sources = [
      { id: 'machine-1', kind: 'remote', target: 'build' },
      { id: 'machine-2', kind: 'remote', target: 'build' },
    ];
    const workspace = { id: 'remote', type: 'ssh-remote', path: 'vscode-remote://ssh-remote+build/home/dev/project' };

    expect(getWorkspaceSessionKey(workspace, sources)).toBeNull();
  });
});

describe('getAggregateState', () => {
  it('returns null for empty sessions', () => {
    expect(getAggregateState([])).toBeNull();
    expect(getAggregateState(null)).toBeNull();
  });

  it('returns working when all sessions are working', () => {
    expect(getAggregateState([{ state: 'working' }, { state: 'working' }])).toBe('working');
  });

  it('returns waiting when any session is waiting (highest urgency)', () => {
    expect(getAggregateState([{ state: 'working' }, { state: 'waiting' }])).toBe('waiting');
  });

  it('returns waiting when all sessions are waiting', () => {
    expect(getAggregateState([{ state: 'waiting' }])).toBe('waiting');
  });

  it('returns idle when all sessions are idle', () => {
    expect(getAggregateState([{ state: 'idle' }, { state: 'idle' }])).toBe('idle');
  });
});

describe('groupUnmatchedSessions', () => {
  const s = (sessionId, cwd, state) => ({ sessionId, cwd, state, pid: 1 });
  const ws = (path) => ({ id: path, type: 'local', path: `file://${path}` });

  it('returns [] when there are no sessions', () => {
    expect(groupUnmatchedSessions([], new Map())).toEqual([]);
  });

  it('excludes sessions that matched a workspace', () => {
    const sessions = [s('a', '/Users/dev/frank', 'idle'), s('b', '/Users/dev/tools', 'working')];
    const map = buildSessionWorkspaceMap(sessions, [ws('/Users/dev/frank')]);
    const groups = groupUnmatchedSessions(sessions, map);
    expect(groups.map(g => g.cwd)).toEqual(['/Users/dev/tools']);
  });

  it('excludes zombies', () => {
    const groups = groupUnmatchedSessions([s('z', '/Users/dev/tools', 'zombie')], new Map());
    expect(groups).toEqual([]);
  });

  it('groups sessions by folder with per-state counts and the most urgent state', () => {
    const sessions = [
      s('a', '/Users/dev/super-fr', 'idle'),
      s('b', '/Users/dev/super-fr/', 'working'), // trailing slash: same folder
      s('c', '/Users/dev/super-fr', 'idle'),
    ];
    const [group] = groupUnmatchedSessions(sessions, new Map());
    expect(group).toMatchObject({
      cwd: '/Users/dev/super-fr',
      name: 'super-fr',
      state: 'working',
      counts: { working: 1, waiting: 0, idle: 2 },
    });
    expect(group.sessions.map(x => x.sessionId)).toEqual(['a', 'b', 'c']);
  });

  it('orders by urgency (waiting > working > idle), then by folder name', () => {
    const sessions = [
      s('1', '/x/zeta', 'idle'),
      s('2', '/x/alpha', 'idle'),
      s('3', '/x/mid', 'working'),
      s('4', '/x/late', 'waiting'),
    ];
    expect(groupUnmatchedSessions(sessions, new Map()).map(g => g.name)).toEqual(['late', 'mid', 'alpha', 'zeta']);
  });
});

describe('groupUnmatchedSessions: colliding folder names', () => {
  const s = (sessionId, cwd, state = 'idle') => ({ sessionId, cwd, state, pid: 1 });

  it('adds the parent folder when two folders share a name', () => {
    const groups = groupUnmatchedSessions([
      s('a', '/Users/dev/DERIO_NET/triage-state'),
      s('b', '/Users/dev/STOA/triage-state'),
      s('c', '/Users/dev/tools'),
    ], new Map());
    expect(groups.map(g => g.name)).toEqual(['DERIO_NET/triage-state', 'STOA/triage-state', 'tools']);
  });

  it('adds as many parents as it takes', () => {
    const groups = groupUnmatchedSessions([
      s('a', '/a/same/app'),
      s('b', '/b/same/app'),
    ], new Map());
    expect(groups.map(g => g.name)).toEqual(['a/same/app', 'b/same/app']);
  });

  it('keeps the short name when nothing collides', () => {
    const [group] = groupUnmatchedSessions([s('a', '/Users/dev/tools')], new Map());
    expect(group.name).toBe('tools');
  });
});

describe('groupUnmatchedSessions: host identity', () => {
  it('keeps the same folder path from different hosts in separate groups', () => {
    const sessions = [
      { id: 'local', sessionId: 'l', sourceHostId: 'local', sourceHostLabel: 'Local', cwd: '/work/project', state: 'idle' },
      { id: 'remote', sessionId: 'r', sourceHostId: 'remote-1', sourceHostLabel: 'Build host', cwd: '/work/project', state: 'working' },
    ];

    const groups = groupUnmatchedSessions(sessions, new Map());

    expect(groups).toHaveLength(2);
    expect(groups.map(group => [group.hostId, group.hostLabel, group.cwd])).toEqual([
      ['remote-1', 'Build host', '/work/project'],
      ['local', 'Local', '/work/project'],
    ]);
  });
});

describe('claudeFilterEmptyMessage', () => {
  const g = (counts) => ({ cwd: '/x', name: 'x', state: 'idle', counts: { working: 0, waiting: 0, idle: 0, ...counts }, sessions: [] });

  it('explains when the filtered state exists only in unmatched folders', () => {
    expect(claudeFilterEmptyMessage('working', [g({ working: 1 })]))
      .toBe("No workspace rows have working sessions. 1 is in a folder VS Code doesn't list; see Other sessions above.");
  });

  it('pluralises', () => {
    expect(claudeFilterEmptyMessage('waiting', [g({ waiting: 2 }), g({ waiting: 1 })]))
      .toBe("No workspace rows have waiting sessions. 3 are in folders VS Code doesn't list; see Other sessions above.");
  });

  it('returns null without a filter or without unmatched sessions in that state', () => {
    expect(claudeFilterEmptyMessage(null, [g({ working: 1 })])).toBeNull();
    expect(claudeFilterEmptyMessage('working', [g({ idle: 3 })])).toBeNull();
    expect(claudeFilterEmptyMessage('working', [])).toBeNull();
  });
});
