// Minimal stderr logger. Never pass Studio's raw status or config here: callers log
// summaries (state names, counts) only.

type Level = 'info' | 'warn' | 'error';

let verbose = false;

export function setVerbose(on: boolean): void {
  verbose = on;
}

function stamp(): string {
  return new Date().toISOString().slice(11, 19);
}

function write(level: Level, scope: string, message: string, extra?: unknown): void {
  if (level === 'info' && !verbose) return;
  const suffix = extra === undefined ? '' : ` ${typeof extra === 'string' ? extra : safeJson(extra)}`;
  const line = `[${stamp()}] ${level.padEnd(5)} ${scope}: ${message}${suffix}\n`;
  process.stderr.write(line);
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return String(value);
  }
}

export function logInfo(scope: string, message: string, extra?: unknown): void {
  write('info', scope, message, extra);
}

export function logWarn(scope: string, message: string, extra?: unknown): void {
  write('warn', scope, message, extra);
}

export function logError(scope: string, message: string, extra?: unknown): void {
  write('error', scope, message, extra);
}
