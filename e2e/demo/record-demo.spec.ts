import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { card, cardHandle, column, signIn, status } from '../tests/support.js';

/**
 * Records the README GIF: Alice and Bob side by side on one board. Run against any stack with
 * the demo seed (`pnpm --filter @realtime-kanban/e2e demo:record`); needs ffmpeg.
 */
const size = { width: 760, height: 560 };
const output = fileURLToPath(new URL('../../docs/demo.gif', import.meta.url));
const workDir = fileURLToPath(new URL('../test-results/demo-videos', import.meta.url));

/** A pause the viewer can follow. */
const beat = (page: Page, ms = 700) => page.waitForTimeout(ms);

async function glide(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.move(to.x, to.y, { steps: 25 });
}

test('record the demo GIF', async ({ browser }) => {
  test.setTimeout(120_000);
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });

  const open = async (name: string) => {
    const context: BrowserContext = await browser.newContext({
      viewport: size,
      recordVideo: { dir: `${workDir}/${name}`, size },
    });
    return { context, page: await context.newPage() };
  };
  const a = await open('alice');
  const b = await open('bob');
  const alice = a.page;
  const bob = b.page;

  // Setup, cut from the GIF: both signed in, Alice creates the board.
  await signIn(alice, 'alice@demo.dev');
  await signIn(bob, 'bob@demo.dev');
  await alice.goto('/w/demo');
  const boardTitle = 'Launch plan';
  await alice.getByLabel('Board title').fill(boardTitle);
  await alice.getByRole('button', { name: 'Create' }).click();
  await alice.getByRole('link', { name: boardTitle }).last().click();
  await expect(status(alice)).toHaveText('Online');
  await bob.goto(alice.url());
  await expect(status(bob)).toHaveText('Online');
  await expect(
    bob.getByTestId('presence-avatar').getByRole('img', { name: 'Alice' }),
  ).toBeVisible();
  const start = Date.now();

  // Alice adds cards; they appear on Bob's screen as she presses Enter.
  await beat(alice, 900);
  for (const title of ['Write release notes', 'Record the demo', 'Ship it']) {
    await alice.getByLabel('Add a card to To do').pressSequentially(title, { delay: 35 });
    await alice.getByLabel('Add a card to To do').press('Enter');
    await expect(card(bob, 'To do', title)).toBeVisible();
    await beat(alice, 300);
  }
  await beat(bob);

  // Bob's pointer shows on Alice's screen while he drags a card to "In progress".
  const source = await card(bob, 'To do', 'Record the demo').boundingBox();
  const target = await column(bob, 'In progress').boundingBox();
  if (!source || !target) throw new Error('missing layout boxes');
  const grab = { x: source.x + 30, y: source.y + source.height / 2 };
  await glide(bob, { x: grab.x + 160, y: grab.y + 160 }, grab);
  await bob.mouse.down();
  await glide(bob, grab, { x: target.x + target.width / 2, y: target.y + 70 });
  await bob.mouse.up();
  await expect(card(alice, 'In progress', 'Record the demo')).toBeVisible();
  await beat(bob, 900);

  // Alice opens a card and writes its description; Bob sees "Alice is editing…".
  await cardHandle(alice, 'To do', 'Write release notes').click();
  const description = alice
    .getByTestId('card-dialog')
    .getByRole('textbox', { name: 'Description' });
  await description.click();
  await description.pressSequentially('Highlights: offline sync, presence, version history.', {
    delay: 30,
  });
  await expect(card(bob, 'To do', 'Write release notes').getByTestId('card-editing')).toBeVisible();
  await beat(bob, 1500);
  await alice.keyboard.press('Escape');
  await beat(alice, 800);

  const seconds = (Date.now() - start) / 1000;
  await a.context.close();
  await b.context.close();
  const videoPath = (page: Page) => {
    const video = page.video();
    if (!video) throw new Error('video recording is off');
    return video.path();
  };
  const [aliceVideo, bobVideo] = await Promise.all([videoPath(alice), videoPath(bob)]);

  // Side by side, trimmed to the scripted part, 12 fps with a palette tuned for the UI.
  const offset = (video: string) =>
    Number(
      execFileSync('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'csv=p=0',
        video,
      ])
        .toString()
        .trim(),
    ) - seconds;
  const filter =
    `[0:v]trim=start=${offset(aliceVideo)},setpts=PTS-STARTPTS,pad=iw+4:ih:0:0:color=0xd4d4d8[a];` +
    `[1:v]trim=start=${offset(bobVideo)},setpts=PTS-STARTPTS[b];` +
    `[a][b]hstack=inputs=2,fps=12,scale=1280:-1:flags=lanczos,split[s0][s1];` +
    `[s0]palettegen=max_colors=128:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4`;
  execFileSync('ffmpeg', [
    '-y',
    '-loglevel',
    'error',
    '-i',
    aliceVideo,
    '-i',
    bobVideo,
    '-filter_complex',
    filter,
    output,
  ]);
});
