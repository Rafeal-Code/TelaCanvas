// Built-in prompt snippets. Image templates follow H3-Image's plain still-image
// caption style; the video six-part template reuses the existing local builder.
import { buildSixPartDraft, normalizePromptTags } from "./board-graph.js";
import { promptModeForTarget, promptScopeForTarget } from "./prompt-format.js";

export const PROMPT_TEMPLATES = Object.freeze([
  {
    id: "image.character.turnaround",
    name: "角色三视图",
    category: "角色设定",
    target: "image",
    description: "同一角色的正、侧、背三视图设定表",
    text: `A single character turnaround sheet showing the same character three times in full body, with a front view, a side profile and a back view arranged evenly side by side. The character keeps identical facial features, hairstyle, body proportions, outfit, accessories and colors in every view. A relaxed standing pose with arms at the sides, visible from head to toe. Plain light-gray studio background, soft even lighting, crisp edges and generous margins. Detailed costume construction and material textures, polished stylized concept-art finish.`,
  },
  {
    id: "image.character.expressions",
    name: "角色表情设定表",
    category: "角色设定",
    target: "image",
    description: "同一角色的六种表情头像，排成两行三列",
    text: `A single character expression sheet of the same character, six head-and-shoulder portraits arranged in a tidy two-row by three-column grid. Consistent face, hairstyle and outfit while the expression changes: calm, gentle smile, surprise, thoughtful, determined and bright laughter. Soft neutral background, diffuse studio lighting, clean painterly anime finish with clear facial features and readable silhouettes.`,
  },
  {
    id: "image.style.anime",
    name: "动漫赛璐璐",
    category: "画风",
    target: "image",
    description: "雨夜街头的动漫赛璐璐风格插画",
    text: `An anime-style illustration of a young adult character standing on a quiet city street after rain, seen in a three-quarter medium shot. Crisp cel-shaded linework, flat saturated colors, bright wet pavement reflections, a soft warm rim light against a cool blue evening background. Detailed hair strands and clothing folds, expressive eyes, lively natural pose, high-contrast cinematic composition.`,
  },
  {
    id: "image.style.watercolor",
    name: "水彩插画",
    category: "画风",
    target: "image",
    description: "带纸纹和晕染的田园水彩插画",
    text: `A loose watercolor illustration of a small countryside cottage beside a winding path, surrounded by wildflowers and a few tall trees. Transparent layered washes, soft color bleeding, visible paper grain, delicate ink accents, ample white paper texture showing through the sky and open areas. Warm late-afternoon light, calm storybook mood, balanced composition with the cottage as the focal point.`,
  },
  {
    id: "image.style.pixel",
    name: "像素风",
    category: "画风",
    target: "image",
    description: "雨夜霓虹拉面摊的 16 位像素场景",
    text: `A pixel-art scene of a tiny ramen stall on a rainy neon street at night, rendered with crisp square pixels and a limited palette of teal, magenta, amber and deep navy. A compact isometric view, glowing signs, puddle reflections, a few stylized passersby and a detailed food counter. Clear silhouettes, careful dithering, retro 16-bit adventure-game aesthetic, readable composition.`,
  },
  {
    id: "image.photo.portrait",
    name: "写实棚拍人像",
    category: "摄影",
    target: "image",
    description: "85mm 浅景深、柔光的写实人像",
    text: `A close-up studio portrait of a young adult with short dark hair and a calm expression, natural skin texture, soft catchlights in the eyes, wearing a simple charcoal knit top. Shot on an 85mm lens at waist-up framing, shallow depth of field, soft beauty-dish key light from the front-left, subtle fill and a neutral warm-gray seamless backdrop. Realistic color, gentle contrast, fine fabric weave, cinematic natural finish.`,
  },
  {
    id: "image.product.studio",
    name: "白底棚拍产品图",
    category: "摄影",
    target: "image",
    description: "柔和棚拍光下的电商产品图（把 [product] 换成具体物品）",
    text: `A studio product photograph of a single [product] centered on a seamless pale stone surface, three-quarter angle, full object in focus. Softbox lighting from the upper left creates a gentle shadow and clean highlights along the edges. Neutral warm-white background with generous breathing room, crisp material texture and accurate color, commercial e-commerce photography, 85mm lens, minimalist composition.`,
  },
  {
    id: "image.photo.cinematic",
    name: "电影感雨夜街景",
    category: "摄影",
    target: "image",
    description: "霓虹、积水倒影和低照度氛围的宽银幕夜景",
    text: `A cinematic wide shot of a lone traveler walking through a narrow neon-lit alley after midnight rain, seen from behind in the lower-right third of the frame. Cyan and amber signage reflects on wet brick and shallow puddles. Atmospheric haze, deep shadows, a warm street-lamp rim light, subtle film grain, anamorphic wide-angle composition with strong leading lines and a quiet suspenseful mood.`,
  },
  {
    id: "video.reference.six-sections",
    name: "视频参考 · 六段结构",
    category: "视频结构",
    target: "video",
    targetMode: "video_multiref",
    description: "H3 视频多参考提示词的本地六段骨架",
    builder: "sixPart",
  },
]);

// Editable copies for first-run defaults. The server stores the full list only
// after the user changes it, leaving future bundled defaults available on reset.
export function builtinTemplateCatalog() {
  return PROMPT_TEMPLATES.map((template) => ({ ...template, builtin: true }));
}

export function findPromptTemplate(id, catalog = PROMPT_TEMPLATES) {
  return catalog.find((template) => template.id === id) || null;
}

export function templatesForTarget(target, imageCount = 0, catalog = PROMPT_TEMPLATES) {
  if (!target) return [...catalog];
  const scope = promptScopeForTarget(target);
  const mode = promptModeForTarget(target, imageCount);
  return catalog.filter(
    (template) =>
      template.target === scope && (!template.targetMode || template.targetMode === mode),
  );
}

export function searchPromptTemplates(templates, query) {
  const terms = String(query || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!terms.length) return [...templates];
  return templates.filter((template) => {
    const haystack = [template.name, template.category, template.description, template.text]
      .filter(Boolean)
      .join("\n")
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

export function templateText(template, { text = "", pics = 0 } = {}) {
  if (!template) return "";
  if (template.builder === "sixPart") {
    return buildSixPartDraft(normalizePromptTags(text), pics);
  }
  return template.text || "";
}
