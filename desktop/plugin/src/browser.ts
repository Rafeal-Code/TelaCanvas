// Open a URL in the user's default browser without leaving a console window behind.
// Used by open_canvas({ openInBrowser: true }) and by the standalone launcher.

import { spawn } from 'node:child_process';

export function openBrowserUrl(url: string, platform: NodeJS.Platform = process.platform): void {
  const command = platform === 'win32' ? 'rundll32.exe' : platform === 'darwin' ? 'open' : 'xdg-open';
  const args = platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  try {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => undefined);
    child.unref();
  } catch {
    // The URL is always printed by the caller as a fallback, so a failed opener is never fatal.
  }
}
