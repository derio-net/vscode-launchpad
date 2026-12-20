# Proposal

## Why

Local Claude hooks cannot see remote sessions or OpenCode. Users may run the original Herdr (`herdr`), Herdr Core (`hc`), or both, and should not have to migrate terminals to see their activity in LaunchPad.

## What Changes

- Discover Claude Code and OpenCode sessions through either or both read-only CLIs, retaining provider, agent and host identity even when one source fails.
- Present those sessions in LaunchPad alongside workspace rows and unmatched sessions, with host context visible.
- Preserve existing local Claude session behavior where compatible. This change adds detection and visibility; remote process control is out of scope.

## Capabilities

### New Capabilities
- `opencode-session-detection`: Discover and report OpenCode session state from local and remote Herdr and Herdr Core instances.

### Modified Capabilities
- `claude-session-detection`: Include Claude Code sessions from both providers while preserving existing local detection behavior.
- `claude-session-dashboard`: Present Claude Code and OpenCode sessions from local and remote hosts, with host identity visible in the dashboard.

## Impact

The backend will poll each available CLI independently. The unified API and dashboard will keep host context for local, SSH Remote, and container workspaces. Neither provider requires deployment or configuration by LaunchPad.
