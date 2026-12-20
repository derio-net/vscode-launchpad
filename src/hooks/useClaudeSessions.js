import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { getAgentSessions } from '../api/client';
import { extractConnectionInfo, extractWorkspacePath } from '../utils/workspaceUtils';

const POLL_INTERVAL = 5000;

const normalizePath = (p) => {
  if (!p) return '';
  let normalized = p.replace(/\/+$/, '');
  if (/^[A-Z]:\\/.test(normalized)) normalized = normalized.toLowerCase();
  return normalized;
};

const hostTokens = (value) => {
  if (!value || typeof value !== 'string') return new Set();
  let raw = value.trim();
  try { raw = decodeURIComponent(raw); } catch { /* use the original authority */ }
  raw = raw.replace(/^ssh:\/\//i, '').replace(/^ssh-remote\+/i, '').replace(/\/$/, '');

  const tokens = new Set([raw.toLowerCase()]);
  const at = raw.lastIndexOf('@');
  const authority = at >= 0 ? raw.slice(at + 1) : raw;
  if (at >= 0) tokens.add(raw.slice(0, at).toLowerCase() + '@' + authority.toLowerCase());

  let host = authority;
  if (host.startsWith('[')) {
    const close = host.indexOf(']');
    if (close >= 0) host = host.slice(0, close + 1);
  } else {
    const portAt = host.lastIndexOf(':');
    if (portAt > 0 && /^\d+$/.test(host.slice(portAt + 1))) host = host.slice(0, portAt);
  }
  if (host) tokens.add(host.toLowerCase());
  return tokens;
};

const tokensOverlap = (left, right) => [...left].some(token => right.has(token));

// Both CLIs can observe the same SSH target. Never collapse profiles within
// one provider or join different user/port targets by hostname alone.
const workspaceHostIds = (workspace, sources) => {
  if (!workspace) return [];
  if (workspace.type === 'local') return ['local'];

  const authority = extractConnectionInfo(workspace).display;
  if (!authority) return [];
  const workspaceTokens = hostTokens(authority);
  const matches = sources.filter(source => source?.kind === 'remote'
    && tokensOverlap(hostTokens(source.target), workspaceTokens));
  if (matches.length === 1) return [matches[0].id];
  if (matches.length === 2 && matches[0].target === matches[1].target
    && (matches[0].provider || 'herdr') !== (matches[1].provider || 'herdr')) {
    return matches.map(source => source.id);
  }
  return [];
};

export const resolveWorkspaceHostId = (workspace, sources = []) =>
  workspaceHostIds(workspace, sources)[0] || null;

const workspaceKey = (hostId, path) => hostId && path ? JSON.stringify([hostId, normalizePath(path)]) : null;

export const getWorkspaceSessionKey = (workspace, sources = []) =>
  workspaceKey(resolveWorkspaceHostId(workspace, sources), extractWorkspacePath(workspace));

/**
 * Match a session CWD to a workspace path.
 */
export const matchSessionToWorkspace = (sessionCwd, workspacePath) => {
  const normalizedCwd = normalizePath(sessionCwd);
  const normalizedWs = normalizePath(workspacePath);
  if (!normalizedCwd || !normalizedWs) return false;
  if (normalizedCwd === normalizedWs) return true;
  if (normalizedCwd.startsWith(normalizedWs + '/')) return true;
  if (normalizedWs.startsWith(normalizedCwd + '/')) return true;
  return false;
};

/**
 * Build a map of workspace path -> sessions[] (excludes zombies)
 */
export const buildSessionWorkspaceMap = (sessions, workspaces, sources = []) => {
  const map = new Map();
  if (!sessions.length) return map;
  const rows = workspaces.map(workspace => ({
    hosts: workspaceHostIds(workspace, sources), path: extractWorkspacePath(workspace),
  }));
  for (const session of sessions) {
    if (session.state === 'zombie') continue;
    for (const { hosts, path } of rows) {
      if (!hosts.includes(session.sourceHostId || 'local')) continue;
      if (matchSessionToWorkspace(session.cwd, path)) {
        const key = workspaceKey(hosts[0], path);
        const existing = map.get(key) || [];
        existing.push(session);
        map.set(key, existing);
        break;
      }
    }
  }
  return map;
};

const STATE_RANK = { waiting: 0, error: 1, working: 2, idle: 3, done: 4, unknown: 5 };

export const getAggregateState = (sessions) => {
  if (!sessions?.length) return null;
  let state = 'unknown';
  for (const session of sessions) {
    if (STATE_RANK[session.state] < STATE_RANK[state]) state = session.state;
  }
  return state;
};

const countStates = (sessions) => {
  const counts = { working: 0, waiting: 0, error: 0, idle: 0, done: 0, unknown: 0 };
  for (const { state } of sessions) {
    if (Object.hasOwn(counts, state)) counts[state]++;
    else counts.unknown++;
  }
  return counts;
};

/**
 * Shortest path suffix that tells each folder apart: the folder name, plus only
 * as many parents as needed when names collide (`DERIO_NET/triage-state`).
 * Returns a Map of cwd -> label.
 */
const uniqueFolderLabels = (cwds) => {
  const parts = new Map(cwds.map(cwd => [cwd, cwd.split('/').filter(Boolean)]));
  const depth = new Map(cwds.map(cwd => [cwd, 1]));
  const label = (cwd) => parts.get(cwd).slice(-depth.get(cwd)).join('/') || cwd;

  for (;;) {
    const byLabel = new Map();
    for (const cwd of cwds) {
      const l = label(cwd);
      byLabel.set(l, [...(byLabel.get(l) || []), cwd]);
    }
    const colliding = [...byLabel.values()].filter(list => list.length > 1).flat()
      .filter(cwd => depth.get(cwd) < parts.get(cwd).length);
    if (colliding.length === 0) break;
    colliding.forEach(cwd => depth.set(cwd, depth.get(cwd) + 1));
  }
  return new Map(cwds.map(cwd => [cwd, label(cwd)]));
};

/**
 * Live sessions that landed on no workspace row, grouped by source host and folder:
 *   [{ hostId, hostLabel, cwd, name, state, counts, sessions }]
 * `name` is the folder name, with parents added only when two folders share it.
 * Ordered most urgent first, then by host and folder name.
 * Zombies are excluded; they have their own section.
 */
export const groupUnmatchedSessions = (sessions, sessionMap) => {
  const matched = new Set();
  for (const list of sessionMap.values()) {
    for (const session of list) matched.add(session.id || session.sessionId);
  }

  const groups = new Map();
  for (const session of sessions) {
    if (session.state === 'zombie' || matched.has(session.id || session.sessionId)) continue;
    const cwd = normalizePath(session.cwd);
    if (!cwd) continue;
    const hostId = session.sourceHostId || 'local';
    const hostLabel = session.sourceHostLabel || 'Local';
    // Providers name one SSH target with different host IDs; the target identifies the host.
    const key = JSON.stringify([session.sourceHostTarget ? `ssh:${session.sourceHostTarget}` : hostId, cwd]);
    if (!groups.has(key)) {
      groups.set(key, { key, cwd, hostId, hostLabel, sessions: [] });
    }
    groups.get(key).sessions.push(session);
  }

  const labels = uniqueFolderLabels([...new Set([...groups.values()].map(group => group.cwd))]);

  return [...groups.values()]
    .map(g => ({
      ...g,
      name: labels.get(g.cwd),
      state: getAggregateState(g.sessions),
      counts: countStates(g.sessions),
    }))
    .sort((a, b) => (STATE_RANK[a.state] - STATE_RANK[b.state])
      || a.hostLabel.localeCompare(b.hostLabel)
      || a.name.localeCompare(b.name));
};

/**
 * Why a working/waiting filter shows no rows, when the answer is "those sessions
 * are in folders without a workspace row". Returns null when that isn't the cause.
 */
export const claudeFilterEmptyMessage = (claudeFilter, unmatched) => {
  if (claudeFilter !== 'working' && claudeFilter !== 'waiting') return null;
  const count = unmatched.reduce((n, g) => n + (g.counts[claudeFilter] || 0), 0);
  if (count === 0) return null;
  const where = count === 1 ? 'is in a folder' : 'are in folders';
  return `No workspace rows have ${claudeFilter} sessions. ${count} ${where} VS Code doesn't list; see Other sessions above.`;
};

/**
 * Hook that polls the unified agent-session API and maps sessions to workspaces.
 */
export function useClaudeSessions(workspaces) {
  const [sessions, setSessions] = useState([]);
  const [hookConfigured, setHookConfigured] = useState(false);
  const [sources, setSources] = useState([]);
  const previousStatesRef = useRef(new Map());

  const fetchSessions = useCallback(async () => {
    try {
      const data = await getAgentSessions();
      setHookConfigured(data.hookConfigured || false);
      setSessions(data.sessions || []);
      setSources(data.sources || []);
    } catch {
      setSessions([]);
      setHookConfigured(false);
      setSources([]);
    }
  }, []);

  useEffect(() => {
    fetchSessions();
    const interval = setInterval(fetchSessions, POLL_INTERVAL);
    return () => clearInterval(interval);
  }, [fetchSessions]);

  const sessionMap = useMemo(
    () => buildSessionWorkspaceMap(sessions, workspaces || [], sources),
    [sessions, workspaces, sources]
  );

  const zombies = useMemo(
    () => sessions.filter(s => s.state === 'zombie'),
    [sessions]
  );

  // Detect working -> waiting transitions for notifications
  const transitions = useMemo(() => {
    const newTransitions = [];
    const prevStates = previousStatesRef.current;
    const currentStates = new Map();

    for (const session of sessions) {
      const sessionKey = session.id || `${session.sourceHostId || 'local'}:${session.sessionId}`;
      currentStates.set(sessionKey, session.state);
      const prev = prevStates.get(sessionKey);
      const localClaudeSource = session.source === 'claude-hooks' || session.source?.startsWith('local+');
      if (session.agent === 'claude' && localClaudeSource && prev === 'working' && session.state === 'waiting') {
        newTransitions.push(session);
      }
    }
    previousStatesRef.current = currentStates;
    return newTransitions;
  }, [sessions]);

  const summary = useMemo(() => {
    const live = sessions.filter(s => s.state !== 'zombie');
    const byAgent = {};
    for (const session of live) {
      const agent = session.agent || 'claude';
      if (!byAgent[agent]) {
        byAgent[agent] = { total: 0, working: 0, waiting: 0, error: 0, idle: 0, done: 0, unknown: 0 };
      }
      byAgent[agent].total += 1;
      if (Object.prototype.hasOwnProperty.call(byAgent[agent], session.state)) {
        byAgent[agent][session.state] += 1;
      } else {
        byAgent[agent].unknown += 1;
      }
    }
    return {
      total: live.length,
      ...countStates(live),
      zombies: zombies.length,
      byAgent,
    };
  }, [sessions, zombies]);

  const unmatched = useMemo(
    () => groupUnmatchedSessions(sessions, sessionMap),
    [sessions, sessionMap]
  );

  return { sessions, sessionMap, summary, transitions, zombies, unmatched, hookConfigured, sources, refresh: fetchSessions };
}

export default useClaudeSessions;
