// Native Windows file / folder / save dialogs through PowerShell + System.Windows.Forms.
// The .ps1 scripts are written to the data dir on first use and are ASCII-only; Chinese labels
// and titles travel as command-line arguments (UTF-16), never inside the script text.
// Results come back as one UTF-8 line per path on stdout. Nothing blocks the event loop.

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
  const parts = list.map((k) => `${KIND_LABEL[k]}|${KIND_EXT[k].join(';')}`);
  if (list.length === 3) parts.unshift(`媒体文件|${list.flatMap((k) => KIND_EXT[k]).join(';')}`);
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
`;

export const OPEN_FILE_PS1 = `param([string]$Title = "Select files", [string]$Filter = "All files|*.*", [switch]$Multi)
${OWNER_PRELUDE}
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = $Title
$dlg.Filter = $Filter
$dlg.Multiselect = [bool]$Multi
$dlg.RestoreDirectory = $true
$result = $dlg.ShowDialog($owner)
$owner.Close()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
  foreach ($p in $dlg.FileNames) { [Console]::Out.WriteLine($p) }
}
`;

export const PICK_FOLDER_PS1 = `param([string]$Title = "Select a folder")
${OWNER_PRELUDE}
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = $Title
$dlg.UseDescriptionForTitle = $true
$dlg.ShowNewFolderButton = $true
$result = $dlg.ShowDialog($owner)
$owner.Close()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.WriteLine($dlg.SelectedPath) }
`;

export const SAVE_FILE_PS1 = `param([string]$Title = "Save as", [string]$Filter = "All files|*.*", [string]$Name = "")
${OWNER_PRELUDE}
$dlg = New-Object System.Windows.Forms.SaveFileDialog
$dlg.Title = $Title
$dlg.Filter = $Filter
$dlg.FileName = $Name
$dlg.OverwritePrompt = $true
$dlg.RestoreDirectory = $true
$result = $dlg.ShowDialog($owner)
$owner.Close()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.WriteLine($dlg.FileName) }
`;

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

  /** Write a script once (only when missing) and return its path. Existing files are left alone. */
  private scriptPath(name: keyof typeof SCRIPTS): string {
    const file = join(this.dir, `${name}.ps1`);
    try {
      const existing = readFileSync(file, 'utf8');
      if (existing.length) return file;
    } catch {
      /* not written yet */
    }
    const text = SCRIPTS[name];
    if (!isAsciiOnly(text)) throw new RpcFailure('internal', '对话框脚本必须只含英文字符');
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
    const result = await this.run('pickFolder', { Title: opts.title ?? '选择文件夹' });
    this.assertOk(result, '打开文件夹选择窗口失败');
    return splitLines(result.stdout)[0] ?? null;
  }

  async pickSaveFile(opts: { suggestedName: string; title?: string }): Promise<string | null> {
    const result = await this.run('saveFile', { Title: opts.title ?? '保存到', Filter: saveDialogFilter(opts.suggestedName), Name: opts.suggestedName });
    this.assertOk(result, '打开保存窗口失败');
    return splitLines(result.stdout)[0] ?? null;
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
