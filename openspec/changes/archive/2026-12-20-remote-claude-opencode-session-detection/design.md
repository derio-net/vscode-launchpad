# Design

## Context

The current backend scanner in `server/claudeSessionScanner.js` reads Claude's local session files, gates them on LaunchPad's local hooks, and derives state from local hook files and process checks. `/api/claude-sessions` exposes that cache. The frontend polls it and associates sessions to workspaces by path alone; its table and summary are Claude-specific.

Herdr is an optional external source. The installed Herdr CLI (0.9.5) exposes an `api snapshot` with agent, status, working-directory, pane, and optional native-session fields. Its CLI also supports reading saved remote-machine profiles and requesting a snapshot through a selected profile. No Herdr adapter exists in LaunchPad. This design does not inspect live Herdr sessions or remote hosts.

## Goals / Non-Goals

**Goals:**
- Combine existing local Claude detection with Claude Code and OpenCode sessions reported by local and configured remote Herdr instances.
- Preserve host and agent identity through the API and dashboard, and only associate sessions with workspaces when both host and path match.
- Keep existing local Claude hook controls and the local-only zombie kill operation working.
- Treat Herdr as optional and read-only; a missing or unavailable Herdr source must not disable existing local Claude detection or other sources.

**Non-Goals:**
- Installing, starting, updating, configuring, or authenticating Herdr or its remote servers on the user's behalf.
- Killing or otherwise controlling remote sessions.
- Supporting agent kinds other than Claude Code and OpenCode in this change.
- Replacing VS Code workspace discovery or changing existing workspace URI formats.

## Decisions

### Use Herdr's read-only CLI as the integration boundary

LaunchPad will invoke Herdr through a backend adapter using `execFile` with an argument array (never a shell command string). It will resolve the executable from `HERDR_CLI_PATH` when set, otherwise from `PATH`. The adapter will read the configured machine list, request a local `herdr api snapshot`, and request snapshots for enabled saved machines with `herdr --machine <profile-id> api snapshot`. It will use the saved profile ID rather than accepting arbitrary host strings from the dashboard.

This reuses Herdr's supported local socket and remote-machine forwarding paths, including its existing SSH configuration and credentials. Directly implementing Herdr's socket protocol or opening SSH connections ourselves would duplicate authentication and forwarding behavior. The adapter will only call the read-only list and snapshot commands; it will never add/enable profiles, reconnect, install, or start a server. An unavailable CLI or source yields no Herdr sessions from that source, logs a bounded diagnostic, and does not fail the other sources.

The Herdr scan will run on a configurable interval (default 10 seconds), with local and remote sources queried concurrently, a per-source timeout, and an in-flight guard so slow SSH calls cannot accumulate. The existing Claude hook scanner and frontend API polling retain their current intervals.

### Poll Herdr Core independently

Use `HERDR_CORE_CLI_PATH` or `hc` on PATH. Check `hc server status --json` first because ordinary commands may wake a stopped core. Only query a running core. `hc ls --json` lists local and connected remote terminals together. Join `machine/t7` addresses to machine names and connection states, enriching them with `hc machine ls --json` for SSH targets. Never expose a `via` command as an SSH target. If profile metadata is unavailable, retain the sessions without inferring an SSH target. Do not query disconnected machines or run login, reconnect, setup, terminal input or screen reads.

For live Claude Code and OpenCode candidates, use bounded `hc get <address> --json` calls for the foreground folder (falling back to the launch folder) and current status. Discard exited or changed agents. An agent that reports no status is kept as `unknown` only while `foreground.name` is still that agent; keep only that name, never its arguments. A failed detail read must not discard other terminals. Keep only the fields needed for discovery, not process arguments or terminal contents. The compact list and detail formats are different; do not pass legacy flags to `hc`.

Poll each provider with its own cache and in-flight guard, using the same interval and timeout settings. Scope Core identities by host and terminal, not PID or path. The current CLI exposes no native agent session ID. A local Core Claude record merges with a hook record only when the terminal's foreground PID equals the hook's Claude PID; it never merges with legacy records, remote records or by path. The PID stays internal and is not returned by the API. Preserve `error` as a non-actionable status and map `blocked` to `waiting`. A single exact SSH target shared by one profile per provider can match both; duplicate profiles within a provider or differing targets remain ambiguous. A missing CLI or a stopped local server (`server_not_running` from `herdr`, no running core for `hc`) is reported as `ENOENT` or `SERVER_STOPPED` in API metadata without a dashboard warning; remote failures still warn.

### Normalize Herdr records while preserving their identity and status

The adapter will accept only Herdr agent records whose agent kind identifies Claude Code or OpenCode and that contain a usable working folder and status. A normalized record will carry an agent kind, source-host ID and display label, working folder, host-scoped session identity, and the original Herdr status. Herdr's native session reference will be used when present; otherwise the pane ID will identify the record. The source-host ID is part of every identity so equal session or pane IDs on different machines cannot collide.

Herdr's `blocked` status maps to LaunchPad's existing `waiting` presentation; `working` and `idle` retain their meaning. `done` and `unknown` remain distinct neutral statuses rather than being presented as active or waiting. The original Herdr status is retained in the API record. Local hook-derived Claude states and local zombie detection remain unchanged.

The existing local Claude scanner remains a source so sessions outside Herdr continue to work. A Herdr Claude record is merged with a local scanner record only when their host and native session IDs match exactly; the merged local record retains its PID and start time for current local-only zombie display and kill behavior. Records are not merged based on matching folder paths alone.

### Add a unified sessions API without breaking the Claude API

`GET /api/agent-sessions` will return normalized Claude Code and OpenCode sessions plus source availability metadata. The frontend will consume this endpoint. `GET /api/claude-sessions` will retain its existing `{ hookConfigured, sessions }` response shape and return Claude sessions only, including Herdr-reported Claude records. `hookConfigured` continues to describe the local hook installation; it no longer gates Herdr-reported sessions. The existing Claude kill endpoint remains local-PID-only.

This keeps existing clients compatible while giving the dashboard one source for multi-agent rendering. Herdr source failures are isolated: successful-source sessions remain available, and the failed source is identified in the API metadata instead of being mistaken for a successful empty scan. No stale snapshot from a failed source will be presented as live.

### Match workspaces by host before applying existing path rules

The frontend will normalize a workspace into a host identity and path. Local sessions can match only local workspaces. For SSH workspaces, the existing URI helpers provide the SSH authority; the Herdr machine profile's connection target/aliases resolve that authority to a saved profile ID. The existing path-boundary matching rules then apply within that host. Container workspaces match only when their host/container identity can be resolved unambiguously; otherwise their sessions remain visible under "Other sessions" rather than being attached to a same-path workspace on another host.

Unmatched grouping will use `(source host, normalized working folder)`, not folder path alone, and will display the host label. The source host is the SSH target when the provider reports one, so both providers' reports of one folder on one target form one group; within a row, chips group by agent and state, since every session on a row runs on the row's host. The current Claude table column will become a general agent-status column while retaining its persisted `claude` layout key, preserving existing user column order, width, and visibility settings. Local Claude hook controls continue to follow local hook status; Herdr-reported Claude and OpenCode sessions remain visible independently of that status.

## Risks / Trade-offs

- **Herdr is missing from the desktop app's `PATH`** → support `HERDR_CLI_PATH`, report the source as unavailable, and leave the existing hook-based Claude feature usable.
- **A saved remote machine is offline or requires user authentication** → bound each source call, isolate failures, report source availability, and never attempt reconnect or credential setup automatically.
- **Herdr's agent record changes or omits optional fields** → validate each record independently, preserve raw status, skip malformed records without discarding other agents, and cover schema variants with adapter tests.
- **Workspace URI authority and Herdr profile do not map cleanly (especially containers)** → require a positive host match and show the session as unmatched rather than risk a false workspace association.
- **Herdr and local Claude detection report the same session** → deduplicate only on a matching host-scoped native session ID; prefer a visible duplicate over merging unrelated sessions by path.

## Migration Plan

No persisted data or Herdr configuration is migrated. Add the new API and frontend integration while retaining the Claude endpoint and kill route. Document the optional Herdr prerequisite and `HERDR_CLI_PATH` override. Rollback is an application downgrade: it leaves Herdr profiles, servers, and local Claude hook settings untouched.
