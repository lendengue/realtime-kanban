import { expect, test, type Page } from '@playwright/test';

import { addCard, card, cardHandle, column, openSharedBoard } from './support.js';

const openCard = async (page: Page, columnTitle: string, title: string) => {
  await cardHandle(page, columnTitle, title).click();
  const dialog = page.getByTestId('card-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
};

test('labels, assignees, due dates and checklists sync to everyone', async ({ browser }) => {
  const { alice, bob, close } = await openSharedBoard(browser, 'Details');
  await addCard(alice, 'To do', 'Detailed card');
  const dialog = await openCard(alice, 'To do', 'Detailed card');

  // A new label is created from the card and applied to it.
  await dialog.getByRole('button', { name: 'Labels' }).click();
  await alice.getByLabel('New label').fill('Bug');
  await alice.getByRole('radio', { name: 'Red' }).click();
  await alice.getByRole('button', { name: 'Create label' }).click();
  await expect(alice.getByRole('checkbox', { name: 'Bug' })).toBeChecked();
  await alice.keyboard.press('Escape');

  await dialog.getByRole('button', { name: 'Assign' }).click();
  await alice.getByRole('checkbox', { name: 'Bob' }).click();
  await alice.keyboard.press('Escape');

  await dialog.getByLabel('Due date').fill('2020-01-15');
  await expect(dialog.getByTestId('due-date')).toHaveAttribute('data-status', 'overdue');

  const newItem = dialog.getByLabel('Add an item…');
  await newItem.fill('Write the fix');
  await newItem.press('Enter');
  await newItem.fill('Add a test');
  await newItem.press('Enter');
  await dialog.getByRole('checkbox', { name: 'Write the fix' }).click();
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
  await alice.keyboard.press('Escape');

  const bobCard = card(bob, 'To do', 'Detailed card');
  await expect(bobCard.getByText('Bug', { exact: true })).toBeVisible();
  await expect(bobCard.getByRole('img', { name: 'Bob' })).toBeVisible();
  await expect(bobCard.getByTestId('due-date')).toHaveAttribute('data-status', 'overdue');
  await expect(bobCard).toContainText('1/2');

  // Bob sees the same details in the card and can complete the checklist.
  const bobDialog = await openCard(bob, 'To do', 'Detailed card');
  await bobDialog.getByRole('checkbox', { name: 'Add a test' }).click();
  await expect(card(alice, 'To do', 'Detailed card')).toContainText('2/2');

  await close();
});

test('search and filters only change what the user sees', async ({ browser }) => {
  const { alice, bob, close } = await openSharedBoard(browser, 'Filters');
  await addCard(alice, 'To do', 'Fix the login page');
  await addCard(alice, 'To do', 'Write release notes');
  await expect(bob.getByTestId('card')).toHaveCount(2);

  // "/" jumps to the search box.
  await alice.locator('body').click();
  await alice.keyboard.press('/');
  await expect(alice.getByLabel('Search cards')).toBeFocused();
  await alice.keyboard.type('login');
  await expect(alice.getByTestId('card')).toHaveCount(1);
  await expect(card(alice, 'To do', 'Fix the login page')).toBeVisible();
  await expect(alice.getByRole('status').filter({ hasText: '1 of 2 cards' })).toBeVisible();
  await expect(bob.getByTestId('card')).toHaveCount(2);

  // Filter by label: only the labelled card is left.
  await alice.getByRole('button', { name: 'Clear' }).click();
  await alice.getByRole('button', { name: 'Labels', exact: true }).click();
  await alice.getByLabel('New label').fill('Docs');
  await alice.getByRole('button', { name: 'Create label' }).click();
  await alice.keyboard.press('Escape');
  const dialog = await openCard(alice, 'To do', 'Write release notes');
  await dialog.getByRole('button', { name: 'Labels' }).click();
  const docs = alice.getByRole('checkbox', { name: 'Docs' });
  await docs.click();
  await alice.keyboard.press('Escape');
  await expect(docs).toBeHidden();
  await alice.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await alice.getByRole('button', { name: 'Filter', exact: true }).click();
  await alice.getByRole('menuitemcheckbox', { name: 'Docs' }).click();
  await alice.keyboard.press('Escape');
  await expect(alice.getByTestId('card')).toHaveCount(1);
  await expect(card(alice, 'To do', 'Write release notes')).toBeVisible();
  await expect(bob.getByTestId('card')).toHaveCount(2);

  await close();
});

test('archived cards are restored and WIP limits are shared', async ({ browser }) => {
  const { alice, bob, close } = await openSharedBoard(browser, 'Archive');
  await addCard(alice, 'To do', 'Keep me');
  await addCard(alice, 'To do', 'Archive me');

  await card(alice, 'To do', 'Archive me').hover();
  await alice.getByRole('button', { name: 'Archive card: Archive me' }).click();
  await expect(card(bob, 'To do', 'Archive me')).toHaveCount(0);

  await bob.getByRole('button', { name: /^Archived/ }).click();
  const archived = bob.getByTestId('archived');
  await expect(archived.getByTestId('archived-card')).toHaveText(/Archive me/);
  await archived.getByRole('button', { name: 'Restore: Archive me' }).click();
  await expect(archived.getByTestId('archived-card')).toHaveCount(0);
  await bob.keyboard.press('Escape');
  await expect(card(alice, 'To do', 'Archive me')).toBeVisible();

  // A WIP limit of 1 on a column with two cards turns it red for everyone.
  await alice.getByRole('button', { name: 'Actions for column To do' }).click();
  await alice.getByRole('menuitem', { name: 'Set WIP limit' }).click();
  await alice.getByLabel('WIP limit').fill('1');
  await alice.getByRole('button', { name: 'Save' }).click();
  await expect(column(bob, 'To do')).toHaveAttribute('data-over-limit', 'true');
  await expect(column(bob, 'To do').getByTestId('column-count')).toHaveText('2/1');

  await close();
});

test('versions are saved, previewed and restored as a new change', async ({ browser }) => {
  const { alice, bob, close } = await openSharedBoard(browser, 'History');
  await addCard(alice, 'To do', 'In the version');

  await alice.getByRole('button', { name: 'History', exact: true }).click();
  await alice.getByLabel('Version name (optional)').fill('Before the changes');
  await alice.getByRole('button', { name: 'Save version' }).click();
  await expect(alice.getByTestId('version-preview')).toContainText('In the version');
  await alice.keyboard.press('Escape');

  await addCard(alice, 'To do', 'After the version');
  await expect(card(bob, 'To do', 'After the version')).toBeVisible();

  // Bob previews the saved version (read-only) and restores it for everyone.
  await bob.getByRole('button', { name: 'History', exact: true }).click();
  await bob.getByRole('button', { name: /Before the changes/ }).click();
  const preview = bob.getByTestId('version-preview');
  await expect(preview).toContainText('In the version');
  await expect(preview).not.toContainText('After the version');
  await bob.getByRole('button', { name: 'Restore this version' }).click();
  await bob.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(bob.getByRole('dialog')).toHaveCount(0);

  for (const page of [alice, bob]) {
    await expect(card(page, 'To do', 'After the version')).toHaveCount(0);
    await expect(card(page, 'To do', 'In the version')).toBeVisible();
  }

  // Nothing was lost: the newer card is archived, and the replaced state is a version too.
  await alice.getByRole('button', { name: /^Archived/ }).click();
  await expect(alice.getByTestId('archived-card')).toHaveText(/After the version/);
  await alice.keyboard.press('Escape');
  await alice.getByRole('button', { name: 'History', exact: true }).click();
  await expect(alice.getByTestId('version-list')).toContainText('Before a restore');

  await close();
});

test('keyboard shortcuts', async ({ browser }) => {
  const { alice, close } = await openSharedBoard(browser, 'Shortcuts');

  // "n" starts a card in the focused column (the first one when nothing is focused).
  await alice.locator('body').click();
  await alice.keyboard.press('n');
  await expect(alice.getByLabel('Add a card to To do')).toBeFocused();
  await alice.keyboard.type('Typed after n');
  await alice.keyboard.press('Enter');
  await expect(card(alice, 'To do', 'Typed after n')).toBeVisible();

  await column(alice, 'Done').getByRole('button', { name: 'Rename column: Done' }).focus();
  await alice.keyboard.press('n');
  await expect(alice.getByLabel('Add a card to Done')).toBeFocused();

  await alice.locator('body').click();
  await alice.keyboard.press('?');
  await expect(alice.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await alice.keyboard.press('Escape');
  await expect(alice.getByRole('dialog')).toHaveCount(0);

  await close();
});
