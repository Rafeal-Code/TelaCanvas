// settings.json in the host data dir. Defaults are computed for this machine, a stored file
// overrides key by key, and every change is written atomically and announced to listeners.

import { existsSync } from 'node:fs';
import { mediaKindFromPath } from '../core/media';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { DEFAULT_POLL_SECONDS } from '../core/contract';
import type { AppSettings, HostEvent } from '../core/contract';
import { normalizeBaseUrl, readJson, writeJsonAtomic } from './fsx';
import { badRequest } from './rpc';
import { findStudioInstall } from './tela-setup';

export const SETTINGS_FILE = 'settings.json';
/** How the one-click install reaches GitHub when nothing else is set: direct, then public mirrors. */
export const GITHUB_MIRROR_AUTO = 'auto';
export const GITHUB_MIRROR_OFF = 'off';
const MIN_POLL_SECONDS = 1;
const MAX_POLL_SECONDS = 60;
const MAX_RECENT = 12;

export type SettingsPatch = Partial<AppSettings>;

export interface DefaultSettingsOptions {
  homeDir?: string;
  pathExists?: (path: string) => boolean;
  /** the environment the drive letters and install hints are read from */
  env?: Record<string, string | undefined>;
}

/** `%APPDATA%\TelaCanvas` (or `~/.telacanvas` when APPDATA is unset). */
export function defaultDataDir(env: Record<string, string | undefined> = process.env): string {
  const base = (env.APPDATA ?? '').trim();
  return base ? join(base, 'TelaCanvas') : join(homedir(), '.telacanvas');
}

export function defaultSettings(opts: DefaultSettingsOptions = {}): AppSettings {
  const home = opts.homeDir ?? homedir();
  const exists = opts.pathExists ?? existsSync;
  const env = opts.env ?? process.env;
  const hasDriveE = exists('E:\\');
  // A Tela that is already on this machine is used from the first start; the engine adopts one that
  // appears later on its own.
  const studioDir = findStudioInstall({ exists, env, home: opts.homeDir })?.dir ?? null;
  return {
    projectsDir: hasDriveE ? join('E:\\', 'small model', 'TelaCanvas-projects') : join(home, 'TelaCanvas-projects'),
    studioBaseUrl: 'http://127.0.0.1:17860',
    studioDir,
    ffmpegPath: null,
    libraryRoots: [],
    recentProjects: [],
    lastProjectDir: null,
    pollSeconds: DEFAULT_POLL_SECONDS,
    theme: 'dark',
    autoStartStudio: false,
    githubMirror: GITHUB_MIRROR_AUTO,
  };
}

const KEYS: ReadonlyArray<keyof AppSettings> = ['projectsDir', 'studioBaseUrl', 'studioDir', 'ffmpegPath', 'libraryRoots', 'favorites', 'recentProjects', 'lastProjectDir', 'pollSeconds', 'theme', 'autoStartStudio', 'githubMirror'];

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function stringList(v: unknown, key: string): string[] {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {
    throw badRequest(`「${key}」应该是一组路径`);
  }
  return (v as string[]).map((s) => s.trim()).filter(Boolean);
}

function nullableString(v: unknown, key: string): string | null {
  if (v === null) return null;
  if (typeof v !== 'string') throw badRequest(`「${key}」应该是文字`);
  return v.trim() || null;
}

function absPathOrNull(v: unknown, key: string): string | null {
  const value = nullableString(v, key);
  if (value !== null && !isAbsolute(value)) throw badRequest(`「${key}」应该是完整的绝对路径`);
  return value;
}

/**
 * Merge a partial patch over the current settings. Unknown keys and wrong types are
 * rejected (a typo in a setting name should not be swallowed silently).
 */
export function applyPatch(current: AppSettings, raw: unknown): AppSettings {
  if (!isPlainObject(raw)) throw badRequest('设置内容格式不对');
  const next: AppSettings = { ...current, libraryRoots: [...current.libraryRoots], recentProjects: [...current.recentProjects] };
  for (const key of Object.keys(raw)) {
    if (!KEYS.includes(key as keyof AppSettings)) throw badRequest(`未知的设置项：${key}`);
    const v = raw[key];
    switch (key as keyof AppSettings) {
      case 'projectsDir': {
        const value = absPathOrNull(v, key);
        if (value === null) throw badRequest('「projectsDir」不能为空');
        next.projectsDir = value;
        break;
      }
      case 'studioBaseUrl': {
        if (typeof v !== 'string') throw badRequest('「studioBaseUrl」应该是文字');
        const normalized = normalizeBaseUrl(v);
        if (!normalized) throw badRequest('Studio 地址必须是本机的回环地址，例如 http://127.0.0.1:17860');
        next.studioBaseUrl = normalized;
        break;
      }
      case 'studioDir':
        next.studioDir = absPathOrNull(v, key);
        break;
      case 'ffmpegPath':
        next.ffmpegPath = absPathOrNull(v, key);
        break;
      case 'favorites':
        if (!Array.isArray(v)) throw badRequest('收藏格式不正确');
        next.favorites = v.map(item => {
          if (!isPlainObject(item) || typeof item.path !== 'string' || !isAbsolute(item.path) || !['image','video'].includes(mediaKindFromPath(item.path) || '') || typeof item.label !== 'string' || typeof item.group !== 'string') throw badRequest('收藏素材格式不正确');
          return {path:item.path, label:item.label, group:item.group};
        });
        break;
      case 'libraryRoots':
        next.libraryRoots = stringList(v, key);
        break;
      case 'recentProjects':
        next.recentProjects = stringList(v, key).slice(0, MAX_RECENT);
        break;
      case 'lastProjectDir':
        next.lastProjectDir = absPathOrNull(v, key);
        break;
      case 'pollSeconds': {
        if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw badRequest('「pollSeconds」应该是大于 0 的数字');
        next.pollSeconds = Math.min(MAX_POLL_SECONDS, Math.max(MIN_POLL_SECONDS, Math.round(v * 10) / 10));
        break;
      }
      case 'theme': {
        if (v !== 'dark' && v !== 'light' && v !== 'system') throw badRequest('「theme」只能是 dark、light 或 system');
        next.theme = v;
        break;
      }
      case 'autoStartStudio': {
        if (typeof v !== 'boolean') throw badRequest('「autoStartStudio」只能是开或关');
        next.autoStartStudio = v;
        break;
      }
      case 'githubMirror': {
        if (typeof v !== 'string') throw badRequest('「githubMirror」应该是文字');
        const value = v.trim();
        if (value !== GITHUB_MIRROR_AUTO && value !== GITHUB_MIRROR_OFF && !/^https:\/\/[^\s/]+\/$/.test(value)) {
          throw badRequest('「githubMirror」只能是 auto、off，或者一个以 https:// 开头、以 / 结尾的镜像前缀');
        }
        next.githubMirror = value;
        break;
      }
    }
  }
  return next;
}

function fromStored(defaults: AppSettings, stored: unknown): AppSettings {
  if (!isPlainObject(stored)) return { ...defaults };
  // A damaged or outdated settings file must never keep the app from starting: apply key by key
  // and keep the default for anything that does not validate.
  let next: AppSettings = { ...defaults };
  for (const key of Object.keys(stored)) {
    try {
      next = applyPatch(next, { [key]: stored[key] });
    } catch {
      /* keep the default for this key */
    }
  }
  return next;
}

export interface SettingsStoreOptions {
  dataDir?: string;
  defaults?: AppSettings;
}

export class SettingsStore {
  readonly dir: string;
  readonly file: string;
  private value: AppSettings;
  private listeners = new Set<(settings: AppSettings) => void>();

  constructor(opts: SettingsStoreOptions = {}) {
    this.dir = opts.dataDir ?? defaultDataDir();
    this.file = join(this.dir, SETTINGS_FILE);
    this.value = fromStored(opts.defaults ?? defaultSettings(), readJson(this.file));
  }

  get current(): AppSettings {
    return this.value;
  }

  /** Snapshot that is safe to hand to the renderer. */
  snapshot(): AppSettings {
    return { ...this.value, libraryRoots: [...this.value.libraryRoots], recentProjects: [...this.value.recentProjects] };
  }

  patch(raw: unknown): AppSettings {
    const next = applyPatch(this.value, raw);
    writeJsonAtomic(this.file, next);
    this.value = next;
    for (const fn of this.listeners) fn(this.snapshot());
    return this.snapshot();
  }

  /** Remember a project the user just opened or created (most recent first, existing folders only). */
  rememberProject(dir: string): void {
    const key = dir.toLowerCase();
    const recent = [dir, ...this.value.recentProjects.filter((p) => p.toLowerCase() !== key)].slice(0, MAX_RECENT);
    this.patch({ recentProjects: recent, lastProjectDir: dir });
  }

  onChange(fn: (settings: AppSettings) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
}

export function settingsEvent(settings: AppSettings): HostEvent {
  return { event: 'settings.changed', data: { settings } };
}
