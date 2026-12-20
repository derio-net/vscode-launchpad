# claude-session-detection Specification

## Purpose
Define how the server discovers Claude Code sessions, determines their state from hook state files, detects zombies, gates the feature on hook configuration, and exposes sessions over REST.

## Requirements

### Requirement: Discover Claude Code sessions from filesystem
The system SHALL discover active Claude Code sessions by reading JSON files from the `~/.claude/sessions/` directory.

#### Scenario: Session files are read on poll
- **WHEN** the session scanner runs a scan cycle
- **THEN** all `*.json` files in `~/.claude/sessions/` SHALL be read and parsed
- **AND** each file SHALL be expected to contain `pid`, `sessionId`, `cwd`, `startedAt`, `kind`, and `entrypoint` fields

#### Scenario: Malformed session files are skipped
- **WHEN** a session file contains invalid JSON or missing required fields
- **THEN** the file SHALL be skipped with a warning logged
- **AND** other session files SHALL continue to be processed

#### Scenario: Sessions directory does not exist
- **WHEN** `~/.claude/sessions/` does not exist or is not readable
- **THEN** the scanner SHALL return an empty session list

### Requirement: Validate session liveness by PID
The system SHALL verify that each discovered session's process is still running before reporting it.

#### Scenario: Living process on Unix
- **WHEN** a session file with a PID is found
- **THEN** the system SHALL check liveness using `kill -0 <pid>` (signal 0)
- **AND** if the signal succeeds, the session is considered alive

#### Scenario: Dead process is filtered out
- **WHEN** a session file references a PID that is no longer running
- **THEN** the session SHALL NOT be included in scan results

### Requirement: Determine session state from hook state files
The system SHALL read session state from `~/.claude/vscode-launchpad/state/<sessionId>.json` files written by the LaunchPad Claude Code hook. The location SHALL be derived from the user's home directory, not from the temporary directory, so the hook and the scanner always agree.

#### Scenario: State file exists with "working" type
- **WHEN** a state file contains `{"type": "working", ...}`
- **THEN** the session state SHALL be `"working"`

#### Scenario: State file exists with "waiting" type
- **WHEN** a state file contains `{"type": "waiting", ...}`
- **THEN** the session state SHALL be `"waiting"`

#### Scenario: State file exists with "idle" type
- **WHEN** a state file contains `{"type": "idle", ...}`
- **THEN** the session state SHALL be `"idle"`

#### Scenario: State file does not exist
- **WHEN** no state file exists for a session
- **THEN** the session state SHALL be `"idle"` (default — no hook event fired yet)

#### Scenario: Temporary directory differs between processes
- **WHEN** the server's `TMPDIR` differs from the environment Claude Code runs hooks in (e.g. macOS `/var/folders/…` vs `/tmp`)
- **THEN** the scanner SHALL still read the state written by the hook

### Requirement: Detect zombie sessions
The system SHALL detect orphaned sessions whose terminal or parent process is no longer connected.

#### Scenario: CLI session in tmux with no attached client
- **WHEN** a CLI session's parent tmux server has zero attached clients
- **THEN** the session state SHALL be `"zombie"` regardless of hook state

#### Scenario: CLI session in regular terminal with dead parent
- **WHEN** a CLI session's grandparent process is PID 1 (launchd/init)
- **THEN** the session state SHALL be `"zombie"`

#### Scenario: VS Code extension session with dead parent
- **WHEN** a `claude-vscode` session's parent process is PID 1
- **THEN** the session state SHALL be `"zombie"`

#### Scenario: Zombie state overrides hook state
- **WHEN** a session is detected as zombie
- **THEN** the zombie state SHALL take precedence over any hook-reported state

### Requirement: Gate feature on hook configuration
The system SHALL report the status of the local hook installation and SHALL gate hook-dependent local session data on that status. Herdr-reported Claude Code sessions SHALL remain available independently of local hook configuration.

#### Scenario: Hooks are configured
- **WHEN** the hook installation status is `installed`
- **THEN** `hookConfigured` SHALL be `true` in the API response

#### Scenario: Only partial hooks configured
- **WHEN** `~/.claude/settings.json` contains the LaunchPad hook in some but not all three required hook types
- **THEN** `hookConfigured` SHALL be `false` in the API response
- **AND** hook-dependent local session data SHALL be omitted
- **AND** Claude Code sessions reported by Herdr SHALL remain in the sessions array

#### Scenario: Hook script missing
- **WHEN** all three hook types reference a hook script that does not exist on disk
- **THEN** `hookConfigured` SHALL be `false` in the API response
- **AND** hook-dependent local session data SHALL be omitted
- **AND** Claude Code sessions reported by Herdr SHALL remain in the sessions array

#### Scenario: Hooks are not configured
- **WHEN** the required hooks are missing from `~/.claude/settings.json`
- **THEN** `hookConfigured` SHALL be `false` in the API response
- **AND** hook-dependent local session data SHALL be omitted
- **AND** Claude Code sessions reported by Herdr SHALL remain in the sessions array

### Requirement: Expose sessions via REST API
The system SHALL provide a REST API endpoint that returns sessions with hook configuration status.

#### Scenario: API returns sessions with hook status
- **WHEN** a GET request is made to `/api/claude-sessions`
- **THEN** the response SHALL include `hookConfigured` (boolean) and `sessions` (array)

#### Scenario: API returns empty when hooks not configured
- **WHEN** hooks are not configured
- **THEN** the endpoint SHALL return `{ hookConfigured: false, sessions: [] }`

### Requirement: Kill zombie sessions via API
The system SHALL provide an endpoint to terminate zombie Claude sessions.

#### Scenario: Kill valid claude processes
- **WHEN** a POST request to `/api/claude-sessions/kill` includes `{ pids: [123] }`
- **AND** PID 123 is a running `claude` process
- **THEN** the system SHALL send SIGTERM to PID 123
- **AND** return `{ killed: [123], failed: [] }`

#### Scenario: Refuse to kill non-claude processes
- **WHEN** a POST request includes a PID that is not a `claude` process
- **THEN** the system SHALL NOT send any signal to that PID
- **AND** return it in the `failed` array with a reason

### Requirement: Periodic session scanning
The system SHALL poll for session changes at a configurable interval (default 5 seconds via `CLAUDE_SCAN_INTERVAL` env var).

#### Scenario: Scanner completes within time budget
- **WHEN** the scanner runs
- **THEN** it SHALL complete within 2 seconds under normal conditions (< 20 session files)

### Requirement: Clean up stale state files
The system SHALL remove state files in `~/.claude/vscode-launchpad/state/` that no longer correspond to active sessions.

#### Scenario: State file for dead session is removed
- **WHEN** `~/.claude/vscode-launchpad/state/<sessionId>.json` exists but no matching session is found in `~/.claude/sessions/`
- **THEN** the state file SHALL be deleted

#### Scenario: State directory does not exist
- **WHEN** `~/.claude/vscode-launchpad/state/` does not exist
- **THEN** cleanup SHALL do nothing and SHALL NOT log an error

### Requirement: Discover Claude Code sessions reported by Herdr hosts
The system SHALL include Claude Code sessions reported by configured local and remote Herdr (`herdr`) and Herdr Core (`hc`) instances, independently or together, while retaining local filesystem-based discovery.

#### Scenario: Claude Code session is reported by the local host
- **WHEN** the local `herdr` instance reports a Claude Code session
- **THEN** the session SHALL be included in the Claude Code session results

#### Scenario: Claude Code session is reported by a remote host
- **WHEN** a configured remote `herdr` instance reports a Claude Code session
- **THEN** the session SHALL be included in the Claude Code session results

### Requirement: Preserve host identity for Herdr-reported Claude Code sessions
Each Claude Code session reported by either provider SHALL retain its source host and working folder, and sessions from different hosts SHALL remain distinct.

#### Scenario: Core and legacy Herdr run together
- **WHEN** a Core terminal and a legacy pane report Claude Code in the same folder without a common native session ID
- **THEN** both sessions SHALL remain distinct, even if their terminal and pane identifiers coincide

#### Scenario: Hooks and Core report the same local Claude process
- **WHEN** local hooks report a Claude session and a local Core terminal reports Claude with the same foreground process ID
- **THEN** the system SHALL return one session with the hook's session ID, state and local controls
- **AND** a remote Core terminal with the same process ID SHALL remain a separate session

#### Scenario: Only Core is available
- **WHEN** legacy Herdr and local hooks are absent and Core reports live local and remote Claude Code terminals
- **THEN** both APIs SHALL include those Claude sessions with their respective hosts and no process controls

#### Scenario: Sessions share an identifier across hosts
- **WHEN** two hosts report Claude Code sessions with the same session identifier
- **THEN** the system SHALL retain both as distinct results with their respective host identities

#### Scenario: Session working folder is returned
- **WHEN** the system returns a Claude Code session reported by `herdr`
- **THEN** the session result SHALL include its working folder and source host
