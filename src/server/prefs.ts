// Round 09: local machine / workflow preferences (resolution tier, audio mode, planning GPU and
// model precision). Stored in <dataDir>/prefs.json on this machine only — never in project.json,
// so projects keep the portable creative choices when opened on another machine.
import { join } from 'node:path';
import { readJson, writeJsonAtomic } from './env';
import type { Paths } from './env';
import { normalizeLocalPrefs } from '../core/shotPreflight';
import type { LocalPrefs } from '../core/shotPreflight';

export function localPrefsPath(paths: Paths): string {
  return join(paths.dataDir, 'prefs.json');
}

export function loadLocalPrefs(paths: Paths): LocalPrefs {
  return normalizeLocalPrefs(readJson(localPrefsPath(paths)));
}

export function saveLocalPrefs(paths: Paths, prefs: LocalPrefs): LocalPrefs {
  const normalized = normalizeLocalPrefs(prefs);
  writeJsonAtomic(localPrefsPath(paths), { ...normalized, updatedAt: new Date().toISOString() });
  return normalized;
}
