// The installed Chrome on the graphics card, driven from a Node test, with the flags every
// browser step of this workspace uses.
import { chromium, type Browser } from 'playwright';

const CHROME = process.env.PRESENT_CHROME ?? '/usr/bin/google-chrome';
const CHROME_ARGS = ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'];

export function openChrome(): Promise<Browser> {
  return chromium.launch({ executablePath: CHROME, args: CHROME_ARGS, headless: true });
}
