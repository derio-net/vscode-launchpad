// @ts-check
const { test, expect } = require('@playwright/test');

/** A hook-reported local Claude session, as /api/agent-sessions returns it. */
const local = (session) => ({
  id: `local:${session.sessionId}`,
  agent: 'claude',
  source: 'claude-hooks',
  sourceHostId: 'local',
  sourceHostLabel: 'Local',
  herdrStatus: null,
  entrypoint: 'cli',
  startedAt: Date.now(),
  ...session,
});

// NOTE: API mocks must be installed BEFORE page.goto() — the app polls
// /api/agent-sessions immediately on load, and on a machine where hooks
// are genuinely configured the real response would win over a late mock.
const mockAgentSessions = (page, hookConfigured, sessions, sources = []) =>
  page.route('**/api/agent-sessions', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ hookConfigured, sessions, sources }),
    }));

test.describe('Claude Session Monitor', () => {
  test('Agents column is hidden when hooks not configured and no sessions exist', async ({ page }) => {
    await mockAgentSessions(page, false, []);
    await page.goto('/');
    await page.waitForSelector('.workspace-table', { timeout: 10000 });
    await page.waitForTimeout(6000);
    await expect(page.locator('th:has-text("Agents")')).not.toBeVisible();
    await expect(page.locator('.claude-summary')).not.toBeVisible();
  });

  test('Agents column visible when hooks configured with sessions', async ({ page }) => {
    await mockAgentSessions(page, true, [
      local({ pid: 1, sessionId: 's1', cwd: '/fake', state: 'working' }),
      local({ pid: 2, sessionId: 's2', cwd: '/fake2', state: 'waiting' }),
      local({ pid: 3, sessionId: 's3', cwd: '/fake3', state: 'idle' }),
    ]);
    await page.goto('/');
    await page.waitForSelector('.workspace-table', { timeout: 10000 });

    const summary = page.locator('.claude-summary');
    await expect(summary).toBeVisible({ timeout: 10000 });
    await expect(summary).toContainText('3 sessions');
    await expect(summary).toContainText('working');
    await expect(summary).toContainText('waiting');
    await expect(page.locator('th:has-text("Agents")')).toBeVisible();
  });

  test('Zombie section appears with kill button', async ({ page }) => {
    await mockAgentSessions(page, true, [
      local({ pid: 999, sessionId: 'z1', cwd: '/old/project', startedAt: Date.now() - 3600000, state: 'zombie' }),
    ]);
    await page.goto('/');
    await page.waitForSelector('.workspace-table', { timeout: 10000 });

    const zombieSection = page.locator('.claude-summary-zombies');
    await expect(zombieSection).toBeVisible({ timeout: 10000 });
    await expect(zombieSection).toContainText('1 zombie');
    await expect(zombieSection.locator('.claude-zombie-kill')).toBeVisible();
  });

  test('sessions in folders VS Code does not list appear under Other sessions', async ({ page }) => {
    await page.route('**/api/claude-hooks', route =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'installed', events: {}, legacy: false, scriptPath: '/x' }) }));
    await mockAgentSessions(page, true, [
      local({ pid: 11, sessionId: 'u1', cwd: '/Users/nobody/unlisted-folder', state: 'working' }),
      local({ pid: 12, sessionId: 'u2', cwd: '/Users/nobody/unlisted-folder', state: 'idle' }),
    ]);
    await page.goto('/');
    await page.waitForSelector('.workspace-table', { timeout: 10000 });

    const other = page.getByRole('region', { name: /other sessions/i });
    await expect(other).toBeVisible({ timeout: 10000 });
    await expect(other).toContainText('unlisted-folder');
    await expect(other).toContainText('1 working');
    await expect(other.getByRole('button', { name: 'Open unlisted-folder in VS Code' })).toBeVisible();

    // The working filter has no rows to show: the table says why
    await page.locator('.claude-summary-working').click();
    await expect(page.locator('.no-results')).toContainText("No workspace rows have working sessions");
    await expect(page.locator('.no-results')).toContainText('see Other sessions above');
  });

  test('a remote OpenCode session shows with its host and no controls while hooks are off', async ({ page }) => {
    await mockAgentSessions(page, false, [{
      id: 'remote-opencode',
      sessionId: 'remote-opencode',
      agent: 'opencode',
      source: 'herdr-core',
      sourceHostId: 'hc:build',
      sourceHostLabel: 'build',
      sourceHostTarget: 'build',
      cwd: '/home/dev/remote-project',
      state: 'waiting',
      herdrStatus: 'blocked',
      pid: null,
    }], [{ provider: 'herdr-core', id: 'hc:build', label: 'build', kind: 'remote', target: 'build', available: true, errorCode: null }]);
    await page.goto('/');
    await page.waitForSelector('.workspace-table', { timeout: 10000 });

    await expect(page.locator('th:has-text("Agents")')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('.claude-summary')).toContainText('OpenCode');
    const other = page.getByRole('region', { name: /other sessions/i });
    await expect(other).toContainText('remote-project');
    await expect(other).toContainText('build');
    await expect(other).toContainText('1 waiting');
    await expect(other.getByRole('button', { name: /in VS Code/ })).toHaveCount(0);
    await expect(page.locator('.claude-zombie-kill')).toHaveCount(0);
  });
});
