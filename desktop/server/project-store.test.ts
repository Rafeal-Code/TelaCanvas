import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDocument, createNode } from '../core/graph';
import type { HostEvent, ProjectOpened } from '../core/contract';
import { ProjectStore } from './project-store';
import { SettingsStore } from './settings';
import { removeDir, sleep, tempDir } from './testing';

let tmp: string;
let settings: SettingsStore;
let events: HostEvent[];
let reveals: string[];
let blocker: string | null;
let store: ProjectStore;

beforeEach(() => {
  tmp = tempDir('tc-project');
  settings = new SettingsStore({
    dataDir: join(tmp, 'data'),
    defaults: { projectsDir: join(tmp, 'projects'), studioBaseUrl: 'http://127.0.0.1:17860', studioDir: null, ffmpegPath: null, libraryRoots: [], recentProjects: [], lastProjectDir: null, pollSeconds: 3, theme: 'dark', autoStartStudio: false, githubMirror: 'auto' },
  });
  mkdirSync(settings.current.projectsDir, { recursive: true });
  events = [];
  reveals = [];
  blocker = null;
  store = new ProjectStore({ settings, emit: (e) => events.push(e), canSwitch: () => blocker, reveal: (f) => reveals.push(f), watchDebounceMs: 30 });
});

afterEach(() => {
  store.close();
  removeDir(tmp);
});

function openSample(title = '夜港 栈桥!') {
  return store.create({ title });
}

describe('project.create', () => {
  it('makes a unique ASCII folder with a fresh canvas.json (revision 1) and opens it', () => {
    const opened: ProjectOpened = openSample();
    expect(opened.dir.startsWith(settings.current.projectsDir)).toBe(true);
    expect(opened.dir.split(/[\\/]/).pop()).toBe('project'); // a CJK title has no ASCII letters -> fallback slug
    expect(opened.revision).toBe(1);
    expect(opened.title).toBe('夜港 栈桥!');
    expect(opened.doc.nodes).toEqual([]);
    const raw = JSON.parse(readFileSync(join(opened.dir, 'canvas.json'), 'utf8')) as { revision: number; title: string };
    expect(raw.revision).toBe(1);
    expect(raw.title).toBe('夜港 栈桥!');
    expect(reveals).toEqual([]);
    // remembers the project
    expect(settings.current.recentProjects).toEqual([opened.dir]);
    expect(settings.current.lastProjectDir).toBe(opened.dir);
  });

  it('slugifies ASCII titles and appends -2, -3 when the folder exists', () => {
    const a = store.create({ title: 'Night Harbor' });
    const b = store.create({ title: 'Night  Harbor!' });
    const c = store.create({ title: 'Night Harbor' });
    expect(a.dir.endsWith('Night_Harbor')).toBe(true);
    expect(b.dir.endsWith('Night_Harbor-2')).toBe(true);
    expect(c.dir.endsWith('Night_Harbor-3')).toBe(true);
    expect(readdirSync(settings.current.projectsDir).sort()).toEqual(['Night_Harbor', 'Night_Harbor-2', 'Night_Harbor-3']);
  });

  it('honours parentDir and rejects a missing one', () => {
    const parent = join(tmp, 'elsewhere');
    mkdirSync(parent);
    const made = store.create({ title: 'Else', parentDir: parent });
    expect(made.dir.startsWith(parent)).toBe(true);
    expect(() => store.create({ title: 'x', parentDir: join(tmp, 'nope') })).toThrow(/找不到存放工程的文件夹/);
    expect(() => store.create({ title: 'x', parentDir: 'relative' })).toThrow(/绝对路径/);
  });
});

describe('project.open', () => {
  it('reads the file, remembers its fingerprint and loads runs', () => {
    const made = openSample('Open Me');
    store.close();
    expect(store.open).toBeNull();
    const opened = store.openProject({ dir: made.dir });
    expect(opened.revision).toBe(1);
    expect(opened.runs).toEqual([]);
    expect(store.open?.fp.size).toBeGreaterThan(0);
    expect(() => store.openProject({ dir: join(tmp, 'missing') })).toThrow(/找不到这个工程文件夹/);
    const empty = join(tmp, 'not-a-project');
    mkdirSync(empty);
    expect(() => store.openProject({ dir: empty })).toThrow(/canvas.json/);
    expect(() => store.openProject({ dir: 'relative' })).toThrow(/绝对路径/);
  });

  it('a broken canvas.json is an `io` failure with a plain message, not a crash', () => {
    const made = openSample('Broken');
    store.close();
    writeFileSync(join(made.dir, 'canvas.json'), '{ "title": "x", "nodes": [');
    try {
      store.openProject({ dir: made.dir });
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as { code: string }).code).toBe('io');
      expect((err as Error).message).toMatch(/canvas.json 读不出来/);
    }
    writeFileSync(join(made.dir, 'canvas.json'), JSON.stringify({ id: 'p', createdAt: 'x', updatedAt: 'x', nodes: [{ id: 'n', type: 'nope', position: { x: 0, y: 0 }, data: {} }], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }));
    try {
      store.openProject({ dir: made.dir });
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as { code: string }).code).toBe('io');
      expect((err as Error).message).toMatch(/格式对不上/);
    }
  });

  it('refuses to switch projects while something is running, but may reopen the same one', () => {
    const a = openSample('First');
    const b = store.create({ title: 'Second', parentDir: tmp });
    blocker = '有任务在生成';
    expect(() => store.openProject({ dir: a.dir })).toThrow(/有任务在生成/);
    expect(store.open?.dir).toBe(b.dir);
    expect(() => store.openProject({ dir: b.dir })).not.toThrow();
    blocker = null;
    expect(store.openProject({ dir: a.dir }).dir).toBe(a.dir);
  });
});

describe('project.save', () => {
  it('bumps the revision only when nodes or edges really changed', () => {
    const opened = openSample('Save Me');
    const doc = opened.doc;
    const first = store.save({ doc, expectedRevision: 1 });
    expect(first.revision).toBe(1);
    const doc2 = { ...doc, viewport: { x: 10, y: 20, zoom: 0.5 }, title: 'Renamed' };
    expect(store.save({ doc: doc2, expectedRevision: 1 }).revision).toBe(1);
    const withNode = { ...doc2, nodes: [createNode('video.gen', { x: 0, y: 0 })] };
    expect(store.save({ doc: withNode, expectedRevision: 1 }).revision).toBe(2);
    // same content, different key order: still no bump
    const reordered = { ...withNode, edges: [], nodes: withNode.nodes.map((n) => ({ position: n.position, data: n.data, type: n.type, id: n.id })) };
    expect(store.save({ doc: reordered, expectedRevision: 2 }).revision).toBe(2);
    const raw = JSON.parse(readFileSync(join(opened.dir, 'canvas.json'), 'utf8')) as { revision: number; title: string; viewport: { zoom: number } };
    expect(raw.revision).toBe(2);
    expect(raw.title).toBe('Renamed');
    expect(raw.viewport.zoom).toBe(0.5);
    expect(readdirSync(opened.dir).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('keeps the file identity (id, createdAt) and rejects a stale expectedRevision', () => {
    const opened = openSample('Ident');
    const doc = opened.doc;
    expect(() => store.save({ doc, expectedRevision: 7 })).toThrow(/第 1 版，这里是第 7 版/);
    try {
      store.save({ doc, expectedRevision: 7 });
    } catch (err) {
      expect((err as { code: string }).code).toBe('revision_conflict');
    }
    const foreign = { ...doc, id: 'p_someone_else', createdAt: '2000-01-01T00:00:00.000Z' };
    // A document with another identity never lands in this file, even at the right revision.
    expect(() => store.save({ doc: foreign, expectedRevision: 1 })).toThrow(/不是当前打开的工程/);
    try {
      store.save({ doc: foreign, expectedRevision: 1 });
    } catch (err) {
      expect((err as { code: string }).code).toBe('project_mismatch');
    }
    // Same identity, another createdAt: the file keeps the one it was created with.
    store.save({ doc: { ...doc, createdAt: '2000-01-01T00:00:00.000Z' }, expectedRevision: 1 });
    const raw = JSON.parse(readFileSync(join(opened.dir, 'canvas.json'), 'utf8')) as { id: string; createdAt: string };
    expect(raw.id).toBe(doc.id);
    expect(raw.createdAt).toBe(doc.createdAt);
    expect(() => store.save({ doc: { foo: 1 }, expectedRevision: 1 })).toThrow(/画布内容格式不对/);
    expect(() => store.save({ doc, expectedRevision: '1' })).toThrow(/expectedRevision/);
  });

  it('never writes one project into another: a stale tab after the host switched is refused', () => {
    const a = openSample('Project A');
    const aDoc = a.doc;
    const b = store.create({ title: 'Project B', parentDir: tmp });
    const fileB = join(b.dir, 'canvas.json');
    const beforeB = readFileSync(fileB, 'utf8');
    // Same revision number in both files: only the identity check can tell them apart.
    const stale = { ...aDoc, nodes: [createNode('video.gen', { x: 0, y: 0 })] };
    expect(() => store.save({ doc: stale, expectedRevision: 1 })).toThrow(/不是当前打开的工程/);
    expect(() => store.save({ doc: stale, expectedRevision: 1, dir: a.dir })).toThrow(/另一个工程/);
    expect(() => store.save({ doc: { ...b.doc, nodes: [createNode('text', { x: 0, y: 0 })] }, expectedRevision: 1, dir: a.dir })).toThrow(/另一个工程/);
    for (const params of [{ doc: stale, expectedRevision: 1 }, { doc: stale, expectedRevision: 1, dir: a.dir }]) {
      try {
        store.save(params);
      } catch (err) {
        expect((err as { code: string }).code).toBe('project_mismatch');
        expect((err as { detail?: string }).detail).toBe(b.dir);
      }
    }
    expect(readFileSync(fileB, 'utf8')).toBe(beforeB);
    expect(store.open?.doc.id).toBe(b.doc.id);
    expect(store.save({ doc: { ...b.doc, title: 'B renamed' }, expectedRevision: 1, dir: b.dir }).revision).toBe(1);
    // Case and separators in `dir` do not matter: it is the same folder.
    expect(store.save({ doc: store.open!.doc, expectedRevision: 1, dir: b.dir.toUpperCase() }).dir).toBe(b.dir);
  });

  it('announces every save with the project, the document and the new revision', () => {
    const opened = openSample('Announce');
    const saved = store.save({ doc: { ...opened.doc, nodes: [createNode('text', { x: 0, y: 0 })] }, expectedRevision: 1 });
    expect(saved).toMatchObject({ revision: 2, dir: opened.dir, docId: opened.doc.id });
    expect(typeof saved.savedAt).toBe('string');
    expect(events).toEqual([{ event: 'project.changed', data: { dir: opened.dir, docId: opened.doc.id, revision: 2 } }]);
  });

  it('snapshot() hands out what is open from memory and has no side effects', async () => {
    store.close();
    expect(() => store.snapshot()).toThrow(/还没有打开工程/);
    const opened = openSample('Snapshot');
    const snapshot = store.snapshot();
    expect(snapshot.dir).toBe(opened.dir);
    expect(snapshot.revision).toBe(1);
    expect(snapshot.title).toBe('Snapshot');
    expect(snapshot.runs).toEqual([]);
    // Someone edits the file; the watcher has not looked yet. The snapshot still shows what the
    // host holds (no disk read), while openProject re-reads.
    writeFileSync(join(opened.dir, 'canvas.json'), JSON.stringify({ ...opened.doc, title: 'On disk now', revision: 5 }));
    expect(store.snapshot().title).toBe('Snapshot');
    expect(store.openProject({ dir: opened.dir }).title).toBe('On disk now');
  });

  it('needs an open project', () => {
    store.close();
    expect(() => store.save({ doc: createDocument('x'), expectedRevision: 1 })).toThrow(/还没有打开工程/);
  });
});

describe('external changes', () => {
  it('emits project.changed when someone else edits canvas.json, then guards against overwriting it', async () => {
    const opened = openSample('Watch');
    const file = join(opened.dir, 'canvas.json');
    expect(events).toEqual([]);
    const external = { ...opened.doc, title: 'Edited elsewhere', revision: 4, nodes: [createNode('text', { x: 1, y: 1 })] };
    await sleep(15);
    writeFileSync(file, JSON.stringify(external));
    await sleep(200);
    const changed = events.filter((e) => e.event === 'project.changed');
    expect(changed).toEqual([{ event: 'project.changed', data: { dir: opened.dir, docId: opened.doc.id, revision: 4 } }]);
    expect(store.open?.revision).toBe(4);
    expect(store.open?.doc.title).toBe('Edited elsewhere');
    // a stale tab must not clobber it; the fresh revision may save
    expect(() => store.save({ doc: opened.doc, expectedRevision: 1 })).toThrow(/第 4 版/);
    expect(store.save({ doc: store.open!.doc, expectedRevision: 4 }).revision).toBe(4);
    expect(JSON.parse(readFileSync(file, 'utf8')).title).toBe('Edited elsewhere');
  });

  it('a save through the host is announced once (not twice by the watcher) and invalid external edits are ignored', async () => {
    const opened = openSample('Quiet');
    const file = join(opened.dir, 'canvas.json');
    store.save({ doc: { ...opened.doc, title: 'Mine' }, expectedRevision: 1 });
    await sleep(120);
    // The watcher recognises the host's own write and stays quiet; only the save itself spoke.
    expect(events).toEqual([{ event: 'project.changed', data: { dir: opened.dir, docId: opened.doc.id, revision: 1 } }]);
    await sleep(15);
    writeFileSync(file, '{ broken');
    await sleep(120);
    expect(events).toHaveLength(1);
    expect(store.open?.doc.title).toBe('Mine');
  });
});

describe('project.list / close / reveal', () => {
  it('lists folders with a canvas.json plus recent projects, deduplicated, newest first', async () => {
    const foreign = join(tmp, 'foreign');
    mkdirSync(foreign);
    writeFileSync(join(foreign, 'canvas.json'), JSON.stringify({ ...createDocument('Foreign'), revision: 9 }));
    await sleep(20);
    const a = store.create({ title: 'Aaa' });
    await sleep(20);
    const b = store.create({ title: 'Bbb' });
    mkdirSync(join(settings.current.projectsDir, 'empty-folder'));
    mkdirSync(join(settings.current.projectsDir, 'broken'));
    writeFileSync(join(settings.current.projectsDir, 'broken', 'canvas.json'), 'not json');
    settings.patch({ recentProjects: [foreign, a.dir, a.dir, join(tmp, 'gone')] });
    const items = store.list();
    expect(items.map((i) => i.dir)).toEqual([b.dir, a.dir, foreign]);
    expect(items.map((i) => i.title)).toEqual(['Bbb', 'Aaa', 'Foreign']);
    expect(items.find((i) => i.dir === foreign)?.revision).toBe(9);
    expect(items[0]?.updatedAt >= items[1]?.updatedAt).toBe(true);
    store.close();
    settings.patch({ projectsDir: join(tmp, 'no-such-dir'), recentProjects: [] });
    expect(store.list()).toEqual([]);
  });

  it('close stops the watcher; reveal hands canvas.json to Explorer', async () => {
    const opened = openSample('Reveal');
    store.reveal();
    expect(reveals).toEqual([join(opened.dir, 'canvas.json')]);
    store.close();
    expect(store.open).toBeNull();
    store.close();
    expect(() => store.reveal()).toThrow(/还没有打开工程/);
    writeFileSync(join(opened.dir, 'canvas.json'), JSON.stringify({ ...createDocument('later'), revision: 3 }));
    await sleep(100);
    expect(events).toEqual([]);
    expect(existsSync(opened.dir)).toBe(true);
  });
});
