import { SIX_PART_KEYS, splitSixPart } from "./slop.js";
import { normalizePromptTags } from "./board-graph.js";

function partsOf(text) {
  return /^(?:subject_definitions|detailed_description):/m.test(text) ? splitSixPart(text) : null;
}

function natural(text) {
  return text.replace(/<Picture\s+(\d+)>/gi, "图$1")
    .replace(/<Subject\s+(\d+)>/gi, "主体$1")
    .replace(/\[Shot\s+(\d+)\][ \t]*/gi, (_, number, offset) =>
      offset === 0 && number === "1" ? "" : "镜头" + number + "：");
}

const anchor = /^【锚点】[^\n]*\n/;

// 画面、声音和配乐可直接编辑，素材定义和保留策略留在原始文档里。
export function readablePrompt(source) {
  const text = String(source ?? "");
  const parts = partsOf(text);
  if (!parts) return natural(text.replace(anchor, ""));
  const lines = [parts.detailed_description || parts.summary || ""];
  if (parts.overall_soundscape && parts.overall_soundscape !== "N/A") lines.push("声音：" + parts.overall_soundscape);
  if (parts.non_diegetic_music && parts.non_diegetic_music !== "N/A") lines.push("配乐：" + parts.non_diegetic_music);
  return natural(lines.join("\n"));
}

export function editPrompt(previous, value) {
  const text = String(previous ?? "");
  if (value === readablePrompt(text)) return text;
  if (!value.trim()) return "";
  const prefix = text.match(anchor)?.[0] || "";
  const parts = partsOf(text);
  if (!parts) return prefix + value;
  const encode = line => normalizePromptTags(line).replace(/主体(\d+)/g, "<Subject $1>");
  const [picture, ...audio] = value.split(/\n(?=(?:声音|配乐)[：:])/);
  if (natural(parts.detailed_description || "") !== picture) {
    parts.summary = encode(picture);
    const body = parts.summary.replace(/镜头(\d+)[：:]/g, "[Shot $1] ");
    parts.detailed_description = body.startsWith("[Shot ") ? body : "[Shot 1] " + body;
  }
  parts.overall_soundscape = "N/A";
  parts.non_diegetic_music = "N/A";
  for (const line of audio) {
    const key = line.startsWith("声音") ? "overall_soundscape" : "non_diegetic_music";
    parts[key] = encode(line.slice(3)) || "N/A";
  }
  return prefix + SIX_PART_KEYS.map(key => key + ":\n" + (parts[key] || "N/A")).join("\n\n");
}
