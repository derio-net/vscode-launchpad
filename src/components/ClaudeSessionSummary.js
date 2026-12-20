import React, { useState } from 'react';
import { killClaudeSessions } from '../api/client';
import { folderToVSCodeUri, openVSCodeUri } from '../utils/workspaceUtils';
import { ask } from '@tauri-apps/plugin-dialog';
import './ClaudeSessionSummary.css';

function formatAge(startedAt) {
  if (!startedAt) return '?';
  const ms = Date.now() - startedAt;
  const mins = Math.floor(ms / 60000);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

const OTHER_SESSIONS_LIMIT = 5;

const countLabel = (counts) => ['waiting', 'error', 'working', 'idle', 'done', 'unknown']
  .filter(state => counts[state] > 0)
  .map(state => `${counts[state]} ${state}`)
  .join(' · ');

const AGENT_LABELS = { claude: 'Claude Code', opencode: 'OpenCode' };

function ClaudeSessionSummary({ summary, zombies = [], unmatched = [], sources = [], claudeFilter, onFilterChange, onOpenFolder }) {
  const [killingPids, setKillingPids] = useState(new Set());
  const [showAllOther, setShowAllOther] = useState(false);

  const hasLiveSessions = summary && summary.total > 0;
  const hasZombies = zombies.length > 0;
  // A provider that is not installed, or whose local server is stopped, is simply not in use.
  const unavailableSources = sources.filter(source => !source.available && source.errorCode !== 'ENOENT'
    && !(source.kind === 'local' && source.errorCode === 'SERVER_STOPPED'));

  if (!hasLiveSessions && !hasZombies && unavailableSources.length === 0) return null;

  const handleKill = async (pids) => {
    const count = pids.length;
    const confirmed = await ask(
      `Kill ${count} zombie Claude session${count !== 1 ? 's' : ''}?\n\nThis will terminate the orphaned process${count !== 1 ? 'es' : ''}.`,
      { title: 'Kill Zombie Sessions', kind: 'warning' }
    );
    if (!confirmed) return;

    setKillingPids(prev => new Set([...prev, ...pids]));
    try {
      await killClaudeSessions(pids);
    } catch (err) {
      console.error('Failed to kill sessions:', err);
    }
    // PIDs will disappear on next poll cycle
  };

  const handleOpenFolder = (cwd) => {
    openVSCodeUri(folderToVSCodeUri(cwd));
    if (onOpenFolder) onOpenFolder(cwd);
  };

  const visibleOther = showAllOther ? unmatched : unmatched.slice(0, OTHER_SESSIONS_LIMIT);

  return (
    <div className="claude-summary">
      {hasLiveSessions && (
        <div className="claude-summary-live">
          <div className="claude-summary-icon">⚡</div>
          <div className="claude-summary-text">
            <span className="claude-summary-label">Agent sessions:</span>
            {Object.entries(summary.byAgent || { claude: { total: summary.total } }).map(([agent, counts]) => (
              <span className="agent-summary-count" key={agent}>
                <strong>{AGENT_LABELS[agent] || agent}</strong> {counts.total} session{counts.total !== 1 ? 's' : ''}
              </span>
            ))}
            {summary.working > 0 && (
              <button
                className={`claude-summary-btn claude-summary-working ${claudeFilter === 'working' ? 'claude-summary-btn-active' : ''}`}
                onClick={() => onFilterChange(claudeFilter === 'working' ? null : 'working')}
                title={claudeFilter === 'working' ? 'Clear filter' : 'Show only workspaces with working agents'}
              >
                <span className="claude-dot claude-dot-working" />
                {summary.working} working
              </button>
            )}
            {summary.waiting > 0 && (
              <button
                className={`claude-summary-btn claude-summary-waiting ${claudeFilter === 'waiting' ? 'claude-summary-btn-active' : ''}`}
                onClick={() => onFilterChange(claudeFilter === 'waiting' ? null : 'waiting')}
                title={claudeFilter === 'waiting' ? 'Clear filter' : 'Show only workspaces with waiting agents'}
              >
                <span className="claude-dot claude-dot-waiting" />
                {summary.waiting} waiting
              </button>
            )}
            {summary.idle > 0 && (
              <span className="claude-summary-idle-text">
                <span className="claude-dot claude-dot-idle" />
                {summary.idle} idle
              </span>
            )}
            {summary.error > 0 && <span className="agent-summary-error">{summary.error} error{summary.error === 1 ? '' : 's'}</span>}
            {summary.done > 0 && <span className="agent-summary-neutral">{summary.done} done</span>}
            {summary.unknown > 0 && <span className="agent-summary-neutral">{summary.unknown} unknown</span>}
          </div>
        </div>
      )}

      {unavailableSources.length > 0 && (
        <div className="herdr-source-warning" role="status">
          Session data incomplete for {unavailableSources.map(source =>
            `${source.provider === 'herdr-core' ? 'Herdr Core' : 'Herdr'}: ${source.label}`
          ).join(', ')}.
        </div>
      )}

      {unmatched.length > 0 && (
        <section className="claude-summary-other" aria-labelledby="claude-other-heading">
          <div className="claude-other-header">
            <span id="claude-other-heading" className="claude-other-title">
              Other sessions ({unmatched.length} folder{unmatched.length !== 1 ? 's' : ''})
            </span>
            <span
              className="claude-other-hint"
              title="Agent sessions whose host and folder have no matching row in the table."
            >
              not in VS Code's workspace list
            </span>
          </div>
          <ul className="claude-other-list">
            {visibleOther.map(group => (
              <li key={group.key || `${group.hostId || 'local'}:${group.cwd}`} className="claude-other-item">
                <span className={`claude-dot claude-dot-${group.state}`} aria-hidden="true" />
                <span className="claude-other-name" title={group.cwd}>{group.name}</span>
                <small className="claude-other-host">{group.hostLabel || 'Local'}</small>
                <span className="claude-other-counts">{countLabel(group.counts)}</span>
                {(!group.hostId || group.hostId === 'local') && (
                  <button
                    type="button"
                    className="claude-other-open"
                    onClick={() => handleOpenFolder(group.cwd)}
                    aria-label={`Open ${group.name} in VS Code`}
                    title={`Open ${group.cwd} in VS Code`}
                  >
                    Open in VS Code
                  </button>
                )}
              </li>
            ))}
          </ul>
          {unmatched.length > OTHER_SESSIONS_LIMIT && (
            <button type="button" className="claude-other-toggle" onClick={() => setShowAllOther(v => !v)}>
              {showAllOther ? 'Show fewer' : `Show all (${unmatched.length})`}
            </button>
          )}
        </section>
      )}

      {hasZombies && (
        <div className="claude-summary-zombies">
          <div className="claude-zombie-header">
            <span className="claude-zombie-icon">💀</span>
            <span className="claude-zombie-count">{zombies.length} zombie{zombies.length !== 1 ? 's' : ''}</span>
            {zombies.length > 1 && (
              <button
                className="claude-zombie-kill-all"
                onClick={() => handleKill(zombies.map(z => z.pid))}
                title="Kill all zombie sessions"
              >
                Kill All
              </button>
            )}
          </div>
          <div className="claude-zombie-list">
            {zombies.map(z => {
              const name = z.cwd.split('/').filter(Boolean).pop() || z.cwd;
              const isKilling = killingPids.has(z.pid);
              return (
                <div key={z.pid} className={`claude-zombie-item ${isKilling ? 'claude-zombie-killing' : ''}`}>
                  <span className="claude-zombie-name">{name}</span>
                  <span className="claude-zombie-age">{formatAge(z.startedAt)}</span>
                  <span className="claude-zombie-pid">PID {z.pid}</span>
                  <button
                    className="claude-zombie-kill"
                    onClick={() => handleKill([z.pid])}
                    disabled={isKilling}
                    title={`Kill PID ${z.pid}`}
                  >
                    {isKilling ? '...' : '✕'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export default ClaudeSessionSummary;
