# opencode-session-detection Specification

## Purpose

Provides LaunchPad with visibility into OpenCode sessions reported by Herdr and Herdr Core on local and remote hosts.

## Requirements

### Requirement: Discover OpenCode sessions from local and remote hosts
The system SHALL include OpenCode sessions reported by local and remote Herdr (`herdr`) and Herdr Core (`hc`) independently or together, using only existing running services and read-only queries.

#### Scenario: Core reports a remote agent
- **WHEN** a connected Core machine reports a live OpenCode terminal with a foreground directory different from its launch directory
- **THEN** LaunchPad SHALL use the foreground directory and the remote host, retaining the reported status

#### Scenario: Core agent reports no status
- **WHEN** a live Core terminal still runs OpenCode as its foreground program but reports no agent status
- **THEN** LaunchPad SHALL include the session with an unknown status
- **AND** SHALL drop it once the foreground program is no longer OpenCode

#### Scenario: Partial provider failure
- **WHEN** either CLI, a remote machine, or one terminal query fails
- **THEN** successful sources SHALL remain visible without stale sessions from failed reads
- **AND** LaunchPad SHALL NOT start a stopped Core, reconnect or reconfigure either provider

#### Scenario: OpenCode session is reported by the local host
- **WHEN** the local `herdr` instance reports an OpenCode session
- **THEN** the session SHALL be included in LaunchPad's session results

#### Scenario: OpenCode session is reported by a remote host
- **WHEN** a configured remote `herdr` instance reports an OpenCode session
- **THEN** the session SHALL be included in LaunchPad's session results

### Requirement: Preserve OpenCode session host and workspace context
Each detected OpenCode session SHALL retain its source host, working folder, and status as reported by its provider.

#### Scenario: Session context is returned
- **WHEN** LaunchPad returns a detected OpenCode session
- **THEN** the result SHALL identify it as an OpenCode session and include its source host, working folder, and reported status

### Requirement: Distinguish OpenCode sessions from different hosts
OpenCode sessions reported by different hosts SHALL remain distinct even when their session identifiers are identical.

#### Scenario: Session identifiers collide across hosts
- **WHEN** two hosts report OpenCode sessions with the same session identifier
- **THEN** LaunchPad SHALL retain both sessions as distinct results with their respective host identities
