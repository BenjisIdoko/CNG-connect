/**
 * Pages the service worker must always fetch from the network rather than the stored copy of the app.
 *
 * /admin: its code is deliberately not stored on drivers' phones, so a stored (older) app shell asks for an admin
 * file that a newer deploy has removed, and the page comes up blank. The dashboard needs a connection anyway.
 * Used by vite.config.ts (workbox navigateFallbackDenylist).
 */
export const NETWORK_ONLY_PAGES: RegExp[] = [/^\/admin(?=\/|\?|$)/];
