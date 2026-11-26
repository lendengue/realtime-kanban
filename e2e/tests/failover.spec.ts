import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';

import { addCard, card, openSharedBoard, signIn, status } from './support.js';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

/** Runs `docker compose --profile scale <args>` for the stack the tests are pointed at. */
const compose = (...args: string[]) =>
  execFileSync('docker', ['compose', '--profile', 'scale', ...args], {
    cwd: repoRoot,
    stdio: 'pipe',
  });

// Needs the containerized stack (`pnpm stack:up`) and Docker access: it stops and restarts the
// collab instances behind the load balancer.
test.skip(!process.env.E2E_SCALE_STACK, 'set E2E_SCALE_STACK=1 to run against the scale profile');

test('editing continues while each collab instance is stopped in turn', async ({ browser }) => {
  test.setTimeout(120_000);
  const { alice, bob, close } = await openSharedBoard(browser, 'Failover');

  try {
    for (const instance of ['collab-1', 'collab-2']) {
      // Stopping stores the instance's documents and closes its sockets; its clients reconnect
      // through Caddy to the other instance.
      compose('stop', instance);
      const title = `After stopping ${instance}`;
      await expect(status(alice)).toHaveText('Online', { timeout: 20_000 });
      await expect(status(bob)).toHaveText('Online', { timeout: 20_000 });
      await addCard(alice, 'To do', title);
      await expect(card(bob, 'To do', title)).toBeVisible();

      compose('start', instance);
      compose('up', '--wait', '--no-recreate', instance);
    }

    // Both edits were stored: a browser without a local copy gets them from the server.
    const freshContext = await browser.newContext();
    const fresh = await freshContext.newPage();
    await signIn(fresh, 'bob@demo.dev');
    await fresh.goto(alice.url());
    await expect(card(fresh, 'To do', 'After stopping collab-1')).toBeVisible();
    await expect(card(fresh, 'To do', 'After stopping collab-2')).toBeVisible();
    await freshContext.close();
  } finally {
    compose('up', '--wait', '--no-recreate', 'collab-1', 'collab-2');
    await close();
  }
});
