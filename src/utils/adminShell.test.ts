import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NETWORK_ONLY_PAGES } from '../config/pwaPages';

/**
 * The admin code is left out of the offline copy, so a stored (older) app shell asks for an admin file that a
 * newer deploy has removed, and /admin comes up blank. /admin must therefore always take its page from the network.
 */
const fromNetwork = (path: string) => NETWORK_ONLY_PAGES.some((pattern) => pattern.test(path));
const viteConfig = () => readFileSync(join(__dirname, '../..', 'vite.config.ts'), 'utf8');

describe('pages the service worker must not serve from the offline copy', () => {
  it('covers every way of opening the admin page', () => {
    for (const path of ['/admin', '/admin/', '/admin/users', '/admin?tab=users']) expect(fromNetwork(path), path).toBe(true);
  });

  it("leaves the drivers' app available offline", () => {
    for (const path of ['/', '/?station=abc', '/administrator', '/stations/admin']) expect(fromNetwork(path), path).toBe(false);
  });

  it('is what the service worker is built with', () => {
    expect(viteConfig()).toMatch(/navigateFallbackDenylist:\s*NETWORK_ONLY_PAGES/);
  });

  it('is still needed: the admin code is not in the offline copy', () => {
    expect(viteConfig()).toMatch(/globIgnores:[^\]]*AdminScreen-\*\.js/);
  });
});
