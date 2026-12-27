'use strict';
const { test, expect } = require('@playwright/test');
const path = require('node:path');
const Tada = require('../www/src/tada.js');

const PHOTO = path.join(__dirname, '../www/icons/preview.png');
const CHART = '#' + Tada.encode({ kid: 'Mia', parent: 'Dad', chores: ['Dishes', 'Homework'] });
const WEB_URL = 'https://teamralon.github.io/ta-da/';

/** Stands in for the bridge Capacitor adds to the page inside the iOS app. */
const asApp = (page) => page.addInitScript(() => {
  window.shared = [];
  window.Capacitor = {
    isNativePlatform: () => true,
    Plugins: { Share: { share: (m) => { window.shared.push(m); return Promise.reject(new Error('Share canceled')); } } },
  };
});

test('a kid snaps every chore, shows them, and they survive a reload', async ({ page }) => {
  await page.goto('./' + CHART);
  await expect(page.getByText('Hi Mia!')).toBeVisible();
  await expect(page.locator('#edit')).toBeHidden();
  await page.setInputFiles('#photo-0', PHOTO);
  await expect(page.locator('#count')).toHaveText('1 of 2 done');
  await page.setInputFiles('#photo-1', PHOTO);
  await expect(page.locator('#hello')).toHaveText('Ta-da!');
  await page.reload();
  await expect(page.locator('#count')).toHaveText('2 of 2 done');
  await page.getByRole('button', { name: 'Show Dad' }).click();
  await page.locator('#show-list').getByRole('button', { name: 'Dishes, done' }).click();
  await expect(page.locator('#viewer-place')).toHaveText('1 of 2');
});

test('photos clear after an hour', async ({ page }) => {
  await page.clock.install();
  await page.goto('./' + CHART);
  await page.setInputFiles('#photo-0', PHOTO);
  await expect(page.locator('#count')).toHaveText('1 of 2 done');
  await page.clock.fastForward('01:01:00');
  await expect(page.locator('#count')).toHaveText('0 of 2 done');
});

test('on the web, links use the page address and app-only buttons stay hidden', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible();
  await expect(page.locator('#open-here')).toBeHidden();
});

test('opens with no connection, and so does the privacy page', async ({ page, context }) => {
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await context.setOffline(true);
  await page.goto('./' + CHART);
  await page.reload();
  await expect(page.getByText('Hi Mia!')).toBeVisible();
  await page.goto('./privacy.html');
  await expect(page.getByRole('heading', { name: 'Privacy', exact: true })).toBeVisible();
});

test('in the app: shares a web link, opens the grid here, reopens it, and goes back to edit', async ({ page }) => {
  await asApp(page);
  await page.goto('./');
  await page.getByLabel("Your kid's name").fill('Mia');
  await page.getByRole('button', { name: 'Send to Mia' }).click();
  const [message] = await page.evaluate(() => window.shared);
  expect(message.url.startsWith(WEB_URL + '#')).toBe(true);
  expect(Tada.decode(new URL(message.url).hash).kid).toBe('Mia');
  await expect(page.locator('#link-box')).toBeHidden();

  await page.getByRole('button', { name: 'Open on this device' }).click();
  await expect(page.getByText('Hi Mia!')).toBeVisible();
  await page.goto('about:blank');
  await page.goto('./');
  await expect(page.getByText('Hi Mia!')).toBeVisible();

  await page.getByRole('button', { name: 'Edit chores' }).click();
  await expect(page.getByLabel("Your kid's name")).toHaveValue('Mia');
  expect(await page.evaluate(() => navigator.serviceWorker.getRegistrations().then((r) => r.length))).toBe(0);
});

test('makes no request to another site', async ({ page }) => {
  const others = [];
  page.on('request', (r) => { if (/^http/.test(r.url()) && !r.url().startsWith('http://localhost:8123/')) others.push(r.url()); });
  await page.goto('./' + CHART);
  await page.setInputFiles('#photo-0', PHOTO);
  await expect(page.locator('#count')).toHaveText('1 of 2 done');
  expect(others).toEqual([]);
});
