// Native Windows file / folder / save dialogs through PowerShell + System.Windows.Forms.
// The .ps1 scripts are written to the data dir on first use and are ASCII-only; Chinese labels
// and titles travel as command-line arguments (UTF-16), never inside the script text.
// Results come back as one UTF-8 line per path on stdout. Nothing blocks the event loop.
// Every script takes `-Probe`: it builds its dialog and quits without showing it, which is how the
// tests run them against this machine's real WinForms (the folder dialog used to set a property
// that Windows PowerShell's WinForms does not have, and died before it could open).

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RpcFailure } from './rpc';

export type PickerKind = 'image' | 'video' | 'audio';

export const KIND_EXT: Record<PickerKind, string[]> = {
  image: ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.avif'],
  video: ['.mp4', '.mov', '.webm', '.mkv', '.m4v'],
  audio: ['.wav', '.mp3', '.flac', '.ogg', '.m4a'],
};

const KIND_LABEL: Record<PickerKind, string> = { image: '图片', video: '视频', audio: '音频' };

/** `label|*.ext;*.ext` pairs for a Windows Forms file dialog. */
export function fileDialogFilter(kinds?: PickerKind[]): string {
  const list: PickerKind[] = kinds && kinds.length ? kinds : ['image', 'video', 'audio'];
  const patterns = (k: PickerKind) => KIND_EXT[k].map((ext) => `*${ext}`).join(';');
  const parts = list.map((k) => `${KIND_LABEL[k]}|${patterns(k)}`);
  if (list.length === 3) parts.unshift(`媒体文件|${list.flatMap((k) => KIND_EXT[k].map((ext) => `*${ext}`)).join(';')}`);
  parts.push('所有文件|*.*');
  return parts.join('|');
}

export function saveDialogFilter(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  const ext = dot >= 0 ? fileName.slice(dot).toLowerCase() : '';
  const kind = (Object.keys(KIND_EXT) as PickerKind[]).find((k) => KIND_EXT[k].includes(ext));
  return kind ? `${KIND_LABEL[kind]}|*${ext === '.jpeg' ? '.jpg' : ext}` : '所有文件|*.*';
}

// The owner form is a transparent, top-most 1x1 window in the middle of the screen: the dialog
// it owns shows on top of a full-screen game instead of behind it.
const OWNER_PRELUDE = `
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.StartPosition = "Manual"
$owner.Location = New-Object System.Drawing.Point([int]($wa.X + $wa.Width / 2), [int]($wa.Y + $wa.Height / 2))
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.Opacity = 0
$owner.Show()
$owner.Activate()
`;

export const OPEN_FILE_PS1 = `param([string]$Title = "Select files", [string]$Filter = "All files|*.*", [switch]$Multi, [switch]$Probe)
${OWNER_PRELUDE}
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = $Title
$dlg.Filter = $Filter
$dlg.Multiselect = [bool]$Multi
$dlg.RestoreDirectory = $true
if ($Probe) { [Console]::Out.WriteLine("ok"); $owner.Close(); exit 0 }
$result = $dlg.ShowDialog($owner)
$owner.Close()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
  foreach ($p in $dlg.FileNames) { [Console]::Out.WriteLine($p) }
}
`;

// The modern file dialog with a dummy file name: the folder that is open when "Open" is pressed
// is the chosen one. It has an address bar, favourites and recent places, which the old tree-style
// FolderBrowserDialog lacks. `-Resolve` runs the "what did the user choose" rule on its own, which
// is how it is tested without showing a window.
export const PICK_FOLDER_PS1 = `param([string]$Title = "Select a folder", [string]$Hint = "Choose this folder", [string]$Resolve = "", [switch]$Probe)
function Resolve-Folder([string]$fileName) {
  if (-not $fileName) { return $null }
  if (Test-Path -LiteralPath $fileName -PathType Container) { return $fileName }
  return (Split-Path -Parent $fileName)
}
if ($PSBoundParameters.ContainsKey('Resolve')) {
  $answer = Resolve-Folder $Resolve
  if ($answer) { [Console]::Out.WriteLine($answer) }
  exit 0
}
${OWNER_PRELUDE}
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = $Title
$dlg.ValidateNames = $false
$dlg.CheckFileExists = $false
$dlg.CheckPathExists = $true
$dlg.RestoreDirectory = $true
$dlg.FileName = $Hint
if ($Probe) { [Console]::Out.WriteLine("ok"); $owner.Close(); exit 0 }
$result = $dlg.ShowDialog($owner)
$owner.Close()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
  $chosen = Resolve-Folder $dlg.FileName
  if ($chosen) { [Console]::Out.WriteLine($chosen) }
}
`;

export const SAVE_FILE_PS1 = `param([string]$Title = "Save as", [string]$Filter = "All files|*.*", [string]$Name = "", [switch]$Probe)
${OWNER_PRELUDE}
$dlg = New-Object System.Windows.Forms.SaveFileDialog
$dlg.Title = $Title
$dlg.Filter = $Filter
$dlg.FileName = $Name
$dlg.OverwritePrompt = $true
$dlg.RestoreDirectory = $true
if ($Probe) { [Console]::Out.WriteLine("ok"); $owner.Close(); exit 0 }
$result = $dlg.ShowDialog($owner)
$owner.Close()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.WriteLine($dlg.FileName) }
`;

/** What the folder dialog shows in its file-name box; pressing Open takes the folder around it. */
export const FOLDER_HINT = '选这个文件夹';

export const SCRIPTS: Record<'openFile' | 'pickFolder' | 'saveFile', string> = {
  openFile: OPEN_FILE_PS1,
  pickFolder: PICK_FOLDER_PS1,
  saveFile: SAVE_FILE_PS1,
};

export function isAsciiOnly(text: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /^[\x00-\x7f]*$/.test(text);
}

export interface PickerRunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export type PickerRunner = (file: string, args: string[]) => Promise<PickerRunResult>;

export interface PickersOptions {
  dataDir: string;
  /** test seam: the process runner (default spawns powershell.exe) */
  run?: PickerRunner;
  powershell?: string;
}

export class Pickers {
  private readonly dir: string;
  private readonly runner: PickerRunner;
  private readonly powershell: string;

  constructor(opts: PickersOptions) {
    this.dir = join(opts.dataDir, 'pickers');
    this.runner = opts.run ?? defaultRunner;
    this.powershell = opts.powershell ?? 'powershell.exe';
  }

  /**
   * Make sure the script is on disk in its current form and return its path. The scripts are
   * this app's own, so an outdated copy from an earlier version is replaced.
   */
  private scriptPath(name: keyof typeof SCRIPTS): string {
    const file = join(this.dir, `${name}.ps1`);
    const text = SCRIPTS[name];
    if (!isAsciiOnly(text)) throw new RpcFailure('internal', '对话框脚本必须只含英文字符');
    try {
      if (readFileSync(file, 'ascii') === text) return file;
    } catch {
      /* not written yet */
    }
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(file, text, 'ascii');
    return file;
  }

  /** `true` marks a switch (`-Multi`), a string a named parameter (`-Title "..."`). */
  private run(name: keyof typeof SCRIPTS, params: Record<string, string | true>): Promise<PickerRunResult> {
    const file = this.scriptPath(name);
    const args = ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', file];
    for (const [key, value] of Object.entries(params)) {
      args.push(`-${key}`);
      if (value !== true) args.push(value);
    }
    return this.runner(this.powershell, args);
  }

  async pickFiles(opts: { kinds?: PickerKind[]; multiple?: boolean } = {}): Promise<string[]> {
    const result = await this.run('openFile', { Title: '选择素材', Filter: fileDialogFilter(opts.kinds), ...(opts.multiple ? { Multi: true } : {}) });
    this.assertOk(result, '打开文件选择窗口失败');
    return splitLines(result.stdout);
  }

  async pickFolder(opts: { title?: string } = {}): Promise<string | null> {
    const result = await this.run('pickFolder', { Title: opts.title ?? '选择文件夹', Hint: FOLDER_HINT });
    this.assertOk(result, '打开文件夹选择窗口失败');
    return splitLines(result.stdout)[0] ?? null;
  }

  async pickSaveFile(opts: { suggestedName: string; title?: string }): Promise<string | null> {
    const result = await this.run('saveFile', { Title: opts.title ?? '保存到', Filter: saveDialogFilter(opts.suggestedName), Name: opts.suggestedName });
    this.assertOk(result, '打开保存窗口失败');
    return splitLines(result.stdout)[0] ?? null;
  }

  /**
   * Build each dialog on this machine's real WinForms without showing it, and run the folder
   * dialog's "what was chosen" rule on a real folder. Resolves when everything passes; rejects
   * with PowerShell's own words otherwise. Windows only.
   */
  async selfTest(): Promise<void> {
    const runs: Array<[keyof typeof SCRIPTS, Record<string, string | true>, string]> = [
      ['pickFolder', { Title: '自检', Hint: FOLDER_HINT, Probe: true }, '文件夹选择窗口'],
      ['openFile', { Title: '自检', Filter: fileDialogFilter(), Probe: true }, '文件选择窗口'],
      ['saveFile', { Title: '自检', Filter: saveDialogFilter('a.png'), Name: 'a.png', Probe: true }, '保存窗口'],
    ];
    for (const [name, params, what] of runs) {
      const result = await this.run(name, params);
      this.assertOk(result, `${what}建不起来`);
      if (!result.stdout.includes('ok')) throw new RpcFailure('internal', `${what}自检没有通过`, result.stderr.trim().slice(-300) || undefined);
    }
    // The folder rule: an existing folder is taken as is; anything else (the dummy name, a real
    // file that was clicked) resolves to the folder around it.
    const probeDir = join(this.dir, `probe-${process.pid}`);
    mkdirSync(probeDir, { recursive: true });
    try {
      const cases: Array<[string, string]> = [
        [probeDir, probeDir],
        [join(probeDir, FOLDER_HINT), probeDir],
        [join(probeDir, 'clip one.mp4'), probeDir],
        ['', ''],
      ];
      for (const [given, expected] of cases) {
        const result = await this.run('pickFolder', { Resolve: given });
        this.assertOk(result, '文件夹选择规则自检失败');
        const answer = splitLines(result.stdout)[0] ?? '';
        if (answer.toLowerCase() !== expected.toLowerCase()) {
          throw new RpcFailure('internal', `文件夹选择规则不对：「${given}」被认成了「${answer || '没有选择'}」`);
        }
      }
    } finally {
      rmSync(probeDir, { recursive: true, force: true });
    }
  }

  private assertOk(result: PickerRunResult, what: string): void {
    if (result.code === 0) return;
    const tail = result.stderr.trim().split(/\r?\n/).slice(-3).join(' ');
    throw new RpcFailure('internal', `${what}（PowerShell 退出码 ${result.code}）`, tail || undefined);
  }
}

export function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

function defaultRunner(file: string, args: string[]): Promise<PickerRunResult> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', rejectRun);
    child.on('close', (code) => resolveRun({ code: code ?? -1, stdout, stderr }));
  });
}
