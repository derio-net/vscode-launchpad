# Spec Delta

## MODIFIED Requirements

### Requirement: Claude integration gated on hook configuration
The system SHALL show Claude session UI when local hook-based detection is configured or when Herdr-reported Claude sessions are available. The hook management control and repair banner SHALL continue to reflect local hook installation status.

#### Scenario: Hooks not configured
- **WHEN** the API reports `hookConfigured: false` and no Herdr-reported Claude sessions
- **THEN** the Claude column, summary panel, and Claude indicators SHALL be hidden

#### Scenario: Hooks are configured
- **WHEN** the API reports `hookConfigured: true`
- **THEN** the Claude column and summary panel SHALL be visible

#### Scenario: Hook configuration detected after initial render
- **WHEN** the component mounts before the API has responded
- **AND** the API subsequently reports `hookConfigured: true`
- **THEN** the Claude column SHALL become visible without requiring a page reload
- **AND** this SHALL NOT override a user's manual column visibility toggle

#### Scenario: Herdr reports Claude sessions while local hooks are not configured
- **WHEN** the API reports `hookConfigured: false` and includes Herdr-reported Claude sessions
- **THEN** the Claude session UI SHALL be visible
- **AND** the hook management control SHALL continue to indicate that local hooks are not configured

## ADDED Requirements

### Requirement: Display detected agent sessions with host context
The dashboard SHALL display every live, non-zombie Claude Code or OpenCode session either on its matching workspace row or in the "Other sessions" section, identifying its agent, status, and source host.

#### Scenario: Remote session matches a workspace
- **WHEN** Herdr reports a live Claude Code or OpenCode session whose host and working folder match a workspace
- **THEN** the matching workspace row SHALL show the session's agent, status, and source host

#### Scenario: Remote session has no matching workspace
- **WHEN** Herdr reports a live Claude Code or OpenCode session whose host and working folder match no workspace
- **THEN** the session SHALL appear in "Other sessions" with its working folder and source host

#### Scenario: OpenCode sessions are available while Claude hooks are disabled
- **WHEN** OpenCode sessions are available and local Claude hooks are not configured
- **THEN** the dashboard SHALL display the OpenCode sessions independently of the Claude hook status

### Requirement: Match sessions to workspaces by host and working folder
The dashboard SHALL associate a session with a workspace only when the session's source host matches the workspace host and their paths match according to the existing workspace path-matching behavior.

#### Scenario: One SSH target is shared by both providers
- **WHEN** exactly one Herdr profile and one Core machine have the same SSH target and both report sessions matching that workspace
- **THEN** the row SHALL show sessions from both providers
- **AND** ambiguous host matches SHALL remain in Other sessions

#### Scenario: Core reports an error
- **WHEN** a live Core agent reports `error`
- **THEN** its status SHALL be visible as an error without offering a process control

#### Scenario: Same folder path exists on different hosts
- **WHEN** a session's working folder matches a workspace path but the session and workspace belong to different hosts
- **THEN** the session SHALL NOT be associated with that workspace
- **AND** it SHALL be shown in "Other sessions" with its source host

#### Scenario: Unmatched sessions from different hosts share a folder path
- **WHEN** live sessions from two hosts have the same working-folder path and match no workspace
- **THEN** the dashboard SHALL keep them distinguishable by source host
