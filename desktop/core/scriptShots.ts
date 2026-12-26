// Script text -> shot list. Pure heuristics, no model.

export interface ScriptShot {
  prompt: string;
  seconds: number;
}

const HEADING = /^\s*(#+\s+)?(第\s*[0-9一二三四五六七八九十百]+\s*[场镜幕集]|scene\s*\d|int\.|ext\.|【.+】|▽|■)/i;
const NUMBERED = /^\s*(?:[-*•]|\d+[.、)）]|[（(]\d+[)）])\s*/;
const DURATION = /[（(\[]\s*(\d+(?:\.\d+)?)\s*(?:s|S|秒)\s*[)）\]]/;

/**
 * Split script text into shots: one non-empty line is one shot.
 * - a leading number or bullet ("1." / "2、" / "- ") is removed
 * - headings ("第3场", "Scene 2", "INT.") are dropped
 * - "(3秒)" / "[2.5s]" inside a shot sets its length; otherwise `defaultSeconds`
 */
export function scriptToShots(text: string, defaultSeconds = 5): ScriptShot[] {
  const shots: ScriptShot[] = [];
  for (const rawLine of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    const numbered = NUMBERED.exec(line);
    const body = (numbered ? line.slice(numbered[0].length) : line).trim();
    if (!body) continue;
    if (HEADING.test(body) && body.length < 24) continue;
    const seconds = DURATION.exec(body);
    const prompt = body.replace(DURATION, '').trim();
    if (prompt) shots.push({ prompt, seconds: seconds ? Math.min(60, Math.max(1, Number(seconds[1]))) : defaultSeconds });
  }
  return shots;
}

export const SCRIPT_EXAMPLE = `第1场 夜港栈桥 · 外 · 夜
1. 远景，雨后的栈桥亮着暖黄路灯，镜头缓缓推进。
2. 中景，白毛少女拎着灯从画面右侧走来，停下抬头看灯塔。（3秒）
镜头一转，灯塔顶的光扫过海面，照亮她发梢的雨珠。`;

export function totalSeconds(shots: ScriptShot[]): number {
  return shots.reduce((sum, s) => sum + s.seconds, 0);
}
