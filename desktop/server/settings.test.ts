import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppSettings } from '../core/contract';
import { defaultDataDir, defaultSettings, SettingsStore } from './settings';
import { removeDir, tempDir } from './testing';

const existsNone = () => false;
const existsAll = () => true;

describe('settings defaults', () => {
  it('uses the E: projects folder when drive E exists, else the home folder', () => {
    const onE = defaultSettings({ homeDir: 'C:\\Users\\legion', pathExists: existsAll, env: { SystemDrive: 'C:' } });
    expect(onE.projectsDir).toBe('E:\\small model\\TelaCanvas-projects');
    // With every folder present the first common candidate wins: the system drive's Tela folder.
    expect(onE.studioDir).toBe('C:\\Tela');
    const noE = defaultSettings({ homeDir: 'C:\\Users\\legion', pathExists: existsNone, env: {} });
    expect(noE.projectsDir).toBe(join('C:\\Users\\legion', 'TelaCanvas-projects'));
    expect(noE.studioDir).toBeNull();
    expect(noE).toEqual({ projectsDir: noE.projectsDir, studioBaseUrl: 'http://127.0.0.1:17860', studioDir: null, ffmpegPath: null, libraryRoots: [], recentProjects: [], lastProjectDir: null, pollSeconds: 3, theme: 'dark', autoStartStudio: false, githubMirror: 'auto' } satisfies AppSettings);
  });

  it('finds a Studio install in the common folders, not only under one hard-coded path', () => {
    const home = 'C:\\Users\\legion';
    const appPy = join(home, 'AI', 'Tela', 'studio', 'app.py').toLowerCase();
    const onlyApp = (p: string) => p.toLowerCase() === appPy;
    expect(defaultSettings({ homeDir: home, pathExists: onlyApp, env: {} }).studioDir).toBe(join(home, 'AI', 'Tela'));
    const onlyDrive = (p: string) => p === 'E:\\';
    expect(defaultSettings({ homeDir: home, pathExists: onlyDrive, env: { SystemDrive: 'E:' } }).studioDir).toBeNull();
  });

  it('data dir follows APPDATA', () => {
    expect(defaultDataDir({ APPDATA: 'C:\\Users\\legion\\AppData\\Roaming' })).toBe(join('C:\\Users\\legion\\AppData\\Roaming', 'TelaCanvas'));
    expect(defaultDataDir({}).toLowerCase()).toContain('telacanvas');
  });
});

describe('SettingsStore', () => {
  const defaults: AppSettings = {
    projectsDir: 'C:\\p',
    studioBaseUrl: 'http://127.0.0.1:17860',
    studioDir: null,
    ffmpegPath: null,
    libraryRoots: [],
    recentProjects: [],
    lastProjectDir: null,
    pollSeconds: 3,
    theme: 'dark',
    autoStartStudio: false,
    githubMirror: 'auto',
  };

  it('starts from defaults when there is no file and writes nothing until patched', () => {
    const dir = tempDir('tc-settings');
    const store = new SettingsStore({ dataDir: dir, defaults });
    expect(store.current).toEqual(defaults);
    expect(() => readFileSync(join(dir, 'settings.json'))).toThrow();
    removeDir(dir);
  });

  it('auto-start is off and the GitHub route is auto unless stored otherwise; both are validated', () => {
    const dir = tempDir('tc-settings');
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ autoStartStudio: true, githubMirror: 'https://ghproxy.net/' }));
    const store = new SettingsStore({ dataDir: dir, defaults });
    expect(store.current.autoStartStudio).toBe(true);
    expect(store.current.githubMirror).toBe('https://ghproxy.net/');
    expect(() => store.patch({ autoStartStudio: 'yes' } as unknown as Partial<AppSettings>)).toThrow(/autoStartStudio/);
    expect(() => store.patch({ githubMirror: 'http://ghproxy.net/' } as unknown as Partial<AppSettings>)).toThrow(/githubMirror/);
    expect(() => store.patch({ githubMirror: 'https://gh-proxy.com' } as unknown as Partial<AppSettings>)).toThrow(/githubMirror/);
    expect(store.patch({ githubMirror: 'off' }).githubMirror).toBe('off');
    // A stored value of the wrong shape keeps the default instead of breaking the start.
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ autoStartStudio: 'yes', githubMirror: 42 }));
    expect(new SettingsStore({ dataDir: dir, defaults }).current).toMatchObject({ autoStartStudio: false, githubMirror: 'auto' });
    removeDir(dir);
  });

  it('merges a partial patch, persists it atomically and announces the change', () => {
    const dir = tempDir('tc-settings');
    const store = new SettingsStore({ dataDir: dir, defaults });
    const seen: AppSettings[] = [];
    store.onChange((s) => seen.push(s));
    const next = store.patch({ pollSeconds: 5, libraryRoots: ['D:\\lib'] });
    expect(next.pollSeconds).toBe(5);
    expect(next.libraryRoots).toEqual(['D:\\lib']);
    expect(next.projectsDir).toBe('C:\\p');
    expect(seen).toHaveLength(1);
    const onDisk = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as AppSettings;
    expect(onDisk).toEqual(next);
    expect(readFileSync(join(dir, 'settings.json'), 'utf8').endsWith('\n')).toBe(true);
    // snapshots are copies: mutating one does not change the store
    next.libraryRoots.push('X');
    expect(store.current.libraryRoots).toEqual(['D:\\lib']);
    removeDir(dir);
  });

  it('reloads stored values key by key', () => {
    const dir = tempDir('tc-settings');
    new SettingsStore({ dataDir: dir, defaults }).patch({ studioBaseUrl: 'http://localhost:17999/', pollSeconds: 7 });
    const again = new SettingsStore({ dataDir: dir, defaults });
    expect(again.current.studioBaseUrl).toBe('http://localhost:17999');
    expect(again.current.pollSeconds).toBe(7);
    expect(again.current.projectsDir).toBe('C:\\p');
    removeDir(dir);
  });

  it('a damaged or outdated file never keeps the app from starting', () => {
    const dir = tempDir('tc-settings');
    writeFileSync(join(dir, 'settings.json'), '{ not json');
    expect(new SettingsStore({ dataDir: dir, defaults }).current).toEqual(defaults);
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({ pollSeconds: 'fast', studioBaseUrl: 'http://example.com', projectsDir: 'relative', libraryRoots: 'nope', unknownKey: 1, ffmpegPath: 'C:\\ffmpeg\\bin\\ffmpeg.exe' }),
    );
    const store = new SettingsStore({ dataDir: dir, defaults });
    expect(store.current.pollSeconds).toBe(3);
    expect(store.current.studioBaseUrl).toBe('http://127.0.0.1:17860');
    expect(store.current.projectsDir).toBe('C:\\p');
    expect(store.current.ffmpegPath).toBe('C:\\ffmpeg\\bin\\ffmpeg.exe');
    expect('unknownKey' in store.current).toBe(false);
    removeDir(dir);
  });

  it('rejects unknown keys and values that would break things', () => {
    const dir = tempDir('tc-settings');
    const store = new SettingsStore({ dataDir: dir, defaults });
    expect(() => store.patch({ nope: 1 } as Partial<AppSettings>)).toThrow(/未知的设置项/);
    expect(() => store.patch({ studioBaseUrl: 'http://192.168.1.9:17860' })).toThrow(/回环地址/);
    expect(() => store.patch({ studioBaseUrl: 'http://user:pw@127.0.0.1:17860' })).toThrow(/回环地址/);
    expect(() => store.patch({ projectsDir: 'relative\\dir' })).toThrow(/绝对路径/);
    expect(() => store.patch({ projectsDir: null as unknown as string })).toThrow();
    expect(() => store.patch({ pollSeconds: 0 })).toThrow();
    expect(() => store.patch({ libraryRoots: 'C:\\lib' as unknown as string[] })).toThrow();
    expect(() => store.patch('x')).toThrow();
    expect(store.current).toEqual(defaults);
    removeDir(dir);
  });

  it('normalises the Studio URL and clamps pollSeconds', () => {
    const dir = tempDir('tc-settings');
    const store = new SettingsStore({ dataDir: dir, defaults });
    const next = store.patch({ studioBaseUrl: 'https://localhost:17860/status?x=1', pollSeconds: 999 });
    expect(next.studioBaseUrl).toBe('https://localhost:17860');
    expect(next.pollSeconds).toBe(60);
    expect(store.patch({ pollSeconds: 0.2 }).pollSeconds).toBe(1);
    removeDir(dir);
  });

  it('rememberProject keeps the most recent project first, deduplicated and bounded', () => {
    const dir = tempDir('tc-settings');
    const store = new SettingsStore({ dataDir: dir, defaults });
    for (let i = 0; i < 15; i++) store.rememberProject(`C:\\projects\\p${i}`);
    expect(store.current.recentProjects).toHaveLength(12);
    expect(store.current.recentProjects[0]).toBe('C:\\projects\\p14');
    store.rememberProject('c:\\projects\\P3');
    expect(store.current.recentProjects).toHaveLength(12);
    expect(store.current.recentProjects[0]).toBe('c:\\projects\\P3');
    expect(store.current.recentProjects.filter((p) => p.toLowerCase().endsWith('p3'))).toHaveLength(1);
    expect(store.current.lastProjectDir).toBe('c:\\projects\\P3');
    removeDir(dir);
  });
});
