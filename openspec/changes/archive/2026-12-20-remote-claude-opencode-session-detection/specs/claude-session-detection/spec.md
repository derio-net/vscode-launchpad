# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
