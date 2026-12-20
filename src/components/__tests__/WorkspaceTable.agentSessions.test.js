import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import WorkspaceTable from '../WorkspaceTable';
import { getWorkspaceSessionKey } from '../../hooks/useClaudeSessions';
import { STORAGE_KEY } from '../../utils/tableLayout';

const baseProps = {
  sortConfig: { key: 'lastAccessed', direction: 'desc' },
  onSort: jest.fn(),
  validationStatus: {},
  selectedWorkspaces: new Set(),
  onSelectWorkspace: jest.fn(),
  onSelectAll: jest.fn(),
};

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  jest.clearAllMocks();
});

describe('WorkspaceTable agent sessions', () => {
  it('shows OpenCode and host context when Herdr sessions exist without local Claude hooks', () => {
    const sources = [{ id: 'machine-1', label: 'Build host', kind: 'remote', target: 'build' }];
    const workspace = {
      id: 'remote-project',
      name: 'project',
      type: 'ssh-remote',
      path: 'vscode-remote://ssh-remote+build/home/dev/project',
      lastAccessed: '2026-01-01T00:00:00Z',
    };
    const sessions = [{
      id: 'remote-opencode',
      sessionId: 'native-session',
      agent: 'opencode',
      sourceHostId: 'machine-1',
      sourceHostLabel: 'Build host',
      cwd: '/home/dev/project',
      state: 'working',
    }];
    const sessionMap = new Map([[getWorkspaceSessionKey(workspace, sources), sessions]]);

    render(
      <WorkspaceTable
        {...baseProps}
        workspaces={[workspace]}
        sessionMap={sessionMap}
        sources={sources}
        hookConfigured={false}
        agentSessionsAvailable
      />,
    );

    expect(screen.getByRole('columnheader', { name: /agents/i })).toBeInTheDocument();
    expect(screen.getByText('OpenCode')).toBeInTheDocument();
    expect(screen.getByText('Build host')).toBeInTheDocument();
  });

  it('shows one chip per agent and state when both providers see the row host', () => {
    const sources = [
      { id: 'machine-1', label: 'build', kind: 'remote', target: 'build' },
      { id: 'hc:build', provider: 'herdr-core', label: 'build', kind: 'remote', target: 'build' },
    ];
    const workspace = {
      id: 'remote-project', name: 'project', type: 'ssh-remote',
      path: 'vscode-remote://ssh-remote+build/home/dev/project', lastAccessed: '2026-01-01T00:00:00Z',
    };
    const session = (id, sourceHostId) => ({
      id, agent: 'opencode', sourceHostId, sourceHostLabel: 'build', cwd: '/home/dev/project', state: 'idle',
    });
    const sessionMap = new Map([[getWorkspaceSessionKey(workspace, sources), [
      session('a', 'machine-1'), session('b', 'hc:build'), session('c', 'hc:build'),
    ]]]);

    render(
      <WorkspaceTable
        {...baseProps}
        workspaces={[workspace]}
        sessionMap={sessionMap}
        sources={sources}
        hookConfigured={false}
        agentSessionsAvailable
      />,
    );

    expect(screen.getAllByTitle(/^OpenCode · idle/)).toHaveLength(1);
    expect(screen.getByTitle('OpenCode · idle · build · 3 sessions')).toBeInTheDocument();
  });

  it('honors the existing persisted claude visibility key for the renamed Agents column', () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      order: ['select', 'name', 'claude'],
      visible: { select: true, name: true, claude: false },
      widths: { claude: 240 },
    }));

    render(
      <WorkspaceTable
        {...baseProps}
        workspaces={[]}
        hookConfigured={false}
        agentSessionsAvailable
      />,
    );

    expect(screen.queryByRole('columnheader', { name: /agents/i })).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)).visible.claude).toBe(false);
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)).visible.agents).toBeUndefined();
  });
});
