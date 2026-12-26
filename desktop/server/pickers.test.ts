import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FOLDER_HINT, KIND_EXT, OPEN_FILE_PS1, PICK_FOLDER_PS1, SAVE_FILE_PS1, Pickers, fileDialogFilter, isAsciiOnly, saveDialogFilter, splitLines, type PickerRunResult } from './pickers';

const tmp = () => {
  const dir = join(tmpdir(), `telacanvas-pickers-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

/** A runner that never touches the desktop: it records the script it was asked to run and answers from `reply`. */
function fakeRunner(reply: Partial<PickerRunResult> = {}) {
  const calls: Array<{ file: string; args: string[]; text: string }> = [];
  const run = async (command: string, args: string[]): Promise<PickerRunResult> => {
    // the runner is handed the PowerShell executable and the arguments; the script follows -File
    const file = args[args.indexOf('-File') + 1];
    calls.push({ file, args, text: readFileSync(file, 'ascii') });
    expect(command).toBe('powershell.exe');
    return { code: 0, stdout: '', stderr: '', ...reply };
  };
  return { calls, run };
}

describe('dialog filters and scripts (unit)', () => {
  it('builds Windows Forms filter strings: a label, a bar, patterns, pairs to the end', () => {
    expect(fileDialogFilter()).toMatch(/^媒体文件\|\*\.png;\*\.jpg;[^|]+\|图片\|[^|]+\|视频\|[^|]+\|音频\|[^|]+\|所有文件\|\*\.\*$/);
    expect(fileDialogFilter(['image'])).toBe(`图片|${KIND_EXT.image.map((ext) => `*${ext}`).join(';')}|所有文件|*.*`);
    // every pattern needs the wildcard: ".png" on its own matches no file in the dialog
    expect(fileDialogFilter()).not.toMatch(/\|[.a-z0-9]+;/i);
    expect(fileDialogFilter([])).toBe(fileDialogFilter());
    for (const text of [fileDialogFilter(), fileDialogFilter(['video']), saveDialogFilter('a.png'), saveDialogFilter('clip.MOV'), saveDialogFilter('README')]) {
      const parts = text.split('|');
      expect(parts.length % 2, text).toBe(0);
      expect(parts.every((p, i) => (i % 2 === 0 ? !p.includes('*') : p.includes('*'))), text).toBe(true);
    }
    expect(saveDialogFilter('clip.MOV')).toContain('*.mov');
    expect(saveDialogFilter('photo.jpeg')).toContain('*.jpg');
    expect(saveDialogFilter('noext')).toBe('所有文件|*.*');
  });

  it('keeps every script ASCII-only (they are written as plain ASCII; Chinese travels as arguments)', () => {
    for (const text of [OPEN_FILE_PS1, PICK_FOLDER_PS1, SAVE_FILE_PS1]) {
      expect(isAsciiOnly(text), text.slice(0, 40)).toBe(true);
      expect(text).toContain('[switch]$Probe');
      // the probe leaves before any dialog can appear
      expect(text.indexOf('[switch]$Probe')).toBeLessThan(text.indexOf('ShowDialog($owner)'));
    }
  });

  it('splits result lines and drops blanks', () => {
    expect(splitLines('  C:\\a b\\x.png \r\n\r\nD:\\y.mp4\n')).toEqual(['C:\\a b\\x.png', 'D:\\y.mp4']);
  });
});

describe('Pickers with a recorded runner', () => {
  const dirs: string[] = [];
  const made = () => {
    const dir = tmp();
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('writes its scripts once and passes titles and filters as arguments', async () => {
    const runner = fakeRunner({ stdout: 'E:\\素材\\图 1.png\r\n' });
    const pickers = new Pickers({ dataDir: made(), run: runner.run });
    const picked = await pickers.pickFiles({ kinds: ['image'], multiple: true });
    expect(picked).toEqual(['E:\\素材\\图 1.png']);
    await pickers.pickFolder({ title: '选择素材文件夹' });
    expect(runner.calls).toHaveLength(2);
    expect(runner.calls[0].text).toBe(OPEN_FILE_PS1);
    expect(runner.calls[1].text).toBe(PICK_FOLDER_PS1);
    expect(runner.calls[0].args.slice(0, 6)).toEqual(['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', runner.calls[0].file]);
    expect(runner.calls[0].args).toContain('-Multi');
    const at = runner.calls[0].args.indexOf('-Filter');
    expect(runner.calls[0].args[at + 1]).toBe(fileDialogFilter(['image']));
    expect(runner.calls[1].args[runner.calls[1].args.indexOf('-Hint') + 1]).toBe(FOLDER_HINT);
  });

  it('replaces a script left behind by an earlier version instead of trusting it', async () => {
    const dir = made();
    mkdirSync(join(dir, 'pickers'));
    writeFileSync(join(dir, 'pickers', 'pickFolder.ps1'), '$dlg.UseDescriptionForTitle = $true', 'ascii');
    const runner = fakeRunner();
    await new Pickers({ dataDir: dir, run: runner.run }).pickFolder();
    expect(runner.calls[0].text).toBe(PICK_FOLDER_PS1);
    expect(readFileSync(runner.calls[0].file, 'ascii')).not.toContain('UseDescriptionForTitle');
  });

  it('turns a PowerShell failure into a plain message with the last lines of its output', async () => {
    const runner = fakeRunner({ code: 1, stderr: 'line one\n在此对象上找不到属性\nline three\n' });
    await expect(new Pickers({ dataDir: made(), run: runner.run }).pickFolder()).rejects.toMatchObject({ message: '打开文件夹选择窗口失败（PowerShell 退出码 1）', detail: 'line one 在此对象上找不到属性 line three' });
  });

  it('a cancelled dialog comes back as nothing selected', async () => {
    const runner = fakeRunner({ stdout: '\r\n' });
    const pickers = new Pickers({ dataDir: made(), run: runner.run });
    expect(await pickers.pickFolder()).toBeNull();
    expect(await pickers.pickFiles()).toEqual([]);
    expect(await pickers.pickSaveFile({ suggestedName: 'a.png' })).toBeNull();
  });

  it('selfTest reports a dialog that cannot be built', async () => {
    const runner = fakeRunner({ code: 0, stdout: '' });
    await expect(new Pickers({ dataDir: made(), run: runner.run }).selfTest()).rejects.toMatchObject({ message: '文件夹选择窗口自检没有通过' });
  });
});

// The only check that the dialogs really open on this machine's PowerShell and WinForms: each
// script is run for real with -Probe, which builds the dialog and quits before showing anything.
describe.skipIf(process.platform !== 'win32')('native dialogs on this machine', () => {
  it('all three dialogs can be built by the real PowerShell', async () => {
    const dir = tmp();
    try {
      await new Pickers({ dataDir: dir }).selfTest();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
