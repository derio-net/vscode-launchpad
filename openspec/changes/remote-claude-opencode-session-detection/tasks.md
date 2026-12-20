# Tasks

## 1. Herdr Session Discovery and API

- [x] 1.1 Add a Herdr adapter that resolves `HERDR_CLI_PATH` or `PATH`, reads local and enabled saved-machine snapshots with argument-safe `execFile` calls, and bounds concurrent scans; verify server tests cover local/remote snapshots, malformed output, timeouts, missing CLI, and one source failing without suppressing successful sources.
- [x] 1.2 Normalize Claude Code and OpenCode records with host-scoped identities and raw Herdr status, merge exact-ID local Claude duplicates, and expose `GET /api/agent-sessions`; preserve `GET /api/claude-sessions` and its local-only kill route; verify API tests cover hooks-disabled Herdr sessions, cross-host ID collisions, local-only zombie controls, and legacy response compatibility.
- [x] 1.3 Document the optional Herdr prerequisite, use of already-configured local/remote machines, `HERDR_CLI_PATH`, read-only behavior, and troubleshooting in `README.md`; verify the documented setup matches the implemented commands and environment variable.

## 2. Host-Aware Dashboard

- [x] 2.1 Update the session data hook to consume the unified API and associate sessions by resolved source host before applying existing path matching; group unmatched sessions by host and folder; verify frontend tests cover local/remote matches, identical paths on different hosts, and unresolved hosts remaining unmatched.
- [x] 2.2 Generalize the existing Claude table column and summary to show Claude Code and OpenCode status plus host context, independently of local hook configuration, while retaining the persisted `claude` layout key and local-only kill controls; verify component tests cover Herdr sessions with hooks disabled, status rendering, host labels, and saved column preferences.

- [x] 2.3 Add independent read-only `hc` discovery alongside `herdr`, including host-aware matching, status display and documentation. Verify either CLI alone, both together, stopped Core, partial failures, and colliding host or terminal identities.
- [x] 2.4 Merge a local Core Claude terminal with its hook session when the foreground PID matches the hook PID, keeping remote and non-matching terminals separate; verify server tests cover the merge, remote PID collisions and the PID staying out of API results.

## 3. Integration Verification

- [x] 3.1 Run `openspec validate remote-claude-opencode-session-detection` and `fr isolation exec --branch remote-claude-opencode-session-detection -- npm run test:all`; verify validation and all unit/server tests pass, then run `fr isolation exec --branch remote-claude-opencode-session-detection -- npm run build` and confirm the production frontend builds.
- [x] 3.2 With Herdr running locally, smoke-test local Claude Code and OpenCode sessions; verify workspace association, unmatched display, hook merge by native session ID, a stopped server raising no warning, and no control actions.
- [x] 3.3 With Core running locally, repeat the local smoke test for `hc`, including the hook merge by foreground PID and unreachable machines reported without hiding local sessions.
- [x] 3.4 With an enabled Herdr remote profile and a connected Core machine on the same SSH target, smoke-test remote OpenCode sessions: both providers on one workspace row as one chip per agent and state, statusless Core agents shown as unknown, an unmatched remote folder under Other sessions with its host, and no remote control action.
- [x] 3.5 Repeat 3.4 for remote Claude Code on a host where Claude Code is installed. Do not install agents or reconfigure either provider for this test.
