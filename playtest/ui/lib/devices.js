/**
 * Device matrix. Each entry is a Playwright device descriptor plus the
 * browser engine that matches the real phone (iPhone → WebKit, Android →
 * Chromium) and how far into a game the full scenario should go.
 */

import { devices } from 'playwright';

const d = (name) => {
  const desc = devices[name];
  if (!desc) throw new Error(`Unknown Playwright device: ${name}`);
  return desc;
};

export const DEVICES = [
  // Smallest common iPhone still in use: 375×667, the tightest vertical space.
  { id: 'iphone-se', label: 'iPhone SE 3rd gen (375×667, WebKit)', engine: 'webkit', descriptor: d('iPhone SE (3rd gen)'), maxRounds: 40 },
  // Mainstream iPhone.
  { id: 'iphone-14', label: 'iPhone 14 (390×664, WebKit)', engine: 'webkit', descriptor: d('iPhone 14'), maxRounds: 40 },
  // Mainstream Android.
  { id: 'pixel-7', label: 'Pixel 7 (412×839, Chromium)', engine: 'chromium', descriptor: d('Pixel 7'), maxRounds: 40 },
  // Narrow Android: 360 px wide is the HUD's design floor.
  { id: 'galaxy-s8', label: 'Galaxy S8 (360×740, Chromium)', engine: 'chromium', descriptor: d('Galaxy S8'), maxRounds: 12 },
  // Landscape: phones get turned sideways at the table.
  { id: 'iphone-14-landscape', label: 'iPhone 14 landscape (750×340, WebKit)', engine: 'webkit', descriptor: d('iPhone 14 landscape'), maxRounds: 4 },
  // Tablet sanity check: the board shouldn't be a postage stamp.
  { id: 'ipad-mini', label: 'iPad Mini (768×1024, WebKit)', engine: 'webkit', descriptor: d('iPad Mini'), maxRounds: 4 },
];

export const QUICK_DEVICES = ['iphone-se', 'pixel-7'];
