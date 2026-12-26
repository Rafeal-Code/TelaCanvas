// The only place that launches desktop helpers (Explorer, the default browser). Every call is
// fire-and-forget: nothing here waits for a window, and nothing here ever kills a process.

import { spawn, type SpawnOptions } from 'node:child_process';

export interface Shell {
  /** Open Explorer with `file` selected. */
  revealInExplorer(file: string): void;
  /** Open a file with whatever app the user set as default. */
  openFile(path: string): void;
  /** Open a URL in the default browser. */
  openUrl(url: string): void;
}

const DETACHED: SpawnOptions = { detached: true, stdio: 'ignore', windowsHide: true };

function launch(command: string, args: string[], extra: SpawnOptions = {}): void {
  try {
    const child = spawn(command, args, { ...DETACHED, ...extra });
    // Explorer returns exit code 1 even when it works, and errors here are never fatal.
    child.on('error', () => undefined);
    child.unref();
  } catch {
    /* nothing we can do about a missing shell helper */
  }
}

/** Windows paths are passed verbatim (quoted once) so spaces and commas survive. */
export const windowsShell: Shell = {
  revealInExplorer(file: string): void {
    launch('explorer.exe', [`/select,"${file}"`], { windowsVerbatimArguments: true });
  },
  openFile(path: string): void {
    launch('explorer.exe', [`"${path}"`], { windowsVerbatimArguments: true });
  },
  openUrl(url: string): void {
    // rundll32 hands the address to whatever opens http links on this machine. ("cmd /c start" wants
    // an empty window title before the address, and an empty argument does not survive the hand-over,
    // so the address ended up as the title of a hidden window and no browser ever opened.)
    launch('rundll32.exe', ['url.dll,FileProtocolHandler', url]);
  },
};

/** Test double: records what would have been opened instead of touching the desktop. */
export class RecordingShell implements Shell {
  readonly revealed: string[] = [];
  readonly opened: string[] = [];
  readonly urls: string[] = [];

  revealInExplorer(file: string): void {
    this.revealed.push(file);
  }
  openFile(path: string): void {
    this.opened.push(path);
  }
  openUrl(url: string): void {
    this.urls.push(url);
  }
}
