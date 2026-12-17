import test from "node:test";
import assert from "node:assert/strict";

import {
  ASSET_CATEGORIES,
  ASSET_STATES,
  ASSET_STATE_FILTERS,
  assetBadges,
  assetCategoryOf,
  assetRecord,
  assetKeyFor,
  assetKindOfPath,
  assetStateOf,
  buildMaterialIndex,
  canKeepAsset,
  canTransitionAsset,
  countAssets,
  demoAssets,
  filterAssets,
  formatBytes,
  formatMaterials,
  groupAssets,
  keepErrorMessage,
  keepHintOf,
  keepSummaryOf,
  leaseLabel,
  materialKeyFor,
  materialUsesOf,
  normalizeAssetCard,
  parseAssetCards,
  parseAssetKey,
  parseAssetMeta,
  parseMaterials,
  resolveShotMaterials,
  seedLabel,
  serializeAssetCards,
  targetDirOf,
} from "../../js/materials.js";
import { parseStoryboard, patchStoryboard, serializeStoryboard } from "../../js/storyboard.js";

test("assetKey 由角色前缀与名称派生，变体用 .2 后缀", () => {
  assert.equal(assetKeyFor("角色", "林默"), "char.林默");
  assert.equal(assetKeyFor("场景", "S1"), "loc.s1");
  assert.equal(assetKeyFor("道具", "黄铜钥匙"), "prop.黄铜钥匙");
  assert.equal(assetKeyFor("风格", "Neon Noir"), "style.neon-noir");
  assert.equal(assetKeyFor("音频", "雨声"), "audio.雨声");
  assert.equal(assetKeyFor("模型", "钥匙.blend"), "model.钥匙-blend");
  assert.equal(assetKeyFor("角色", "林默", 2), "char.林默.2");
  assert.equal(assetKeyFor("未知", "门"), "prop.门", "未知类型按道具");
  assert.equal(assetKeyFor("角色", "  "), "char.untitled");

  assert.deepEqual(parseAssetKey("char.林默.2"), { base: "char.林默", variant: 2 });
  assert.deepEqual(parseAssetKey("char.林默"), { base: "char.林默", variant: 1 });
  assert.equal(materialKeyFor("story1", "char.林默"), "mat:story1:char.林默", "生成节点的稳定需求键");
});

test("素材声明按「类型·名称｜必需性｜用途｜顺序」解析，缺省项有默认值", () => {
  const full = parseMaterials("角色·林默｜必需｜参考｜2；场景·S1｜可选｜风格｜1");
  assert.deepEqual(full.items.map((x) => [x.key, x.requirement, x.usage, x.order]), [
    ["loc.s1", "可选", "风格", 1],
    ["char.林默", "必需", "参考", 2],
  ]);
  assert.equal(full.warnings.length, 0);

  const bare = parseMaterials("角色·林默；场景·S1；道具·钥匙");
  assert.deepEqual(bare.items.map((x) => x.order), [1, 2, 3], "省略顺序时按出现顺序");
  assert.ok(bare.items.every((x) => x.requirement === "必需"));
  assert.deepEqual(bare.items.map((x) => x.usage), ["参考", "参考", "参考"]);

  assert.equal(parseMaterials("模型·钥匙").items[0].usage, "模型预览", "用途按类型推断");
  assert.equal(parseMaterials("音频·雨声").items[0].usage, "音频");
  assert.equal(parseMaterials("风格·霓虹").items[0].usage, "风格");

  const variant = parseMaterials("角色·林默#2｜必需｜参考").items[0];
  assert.equal(variant.key, "char.林默.2");
  assert.equal(variant.name, "林默");

  const unknown = parseMaterials("怪兽·影子");
  assert.equal(unknown.items[0].role, "道具");
  assert.match(unknown.warnings[0], /未知素材类型/);

  assert.deepEqual(parseMaterials("无").items, [], "「无」表示本镜没有素材");
  assert.deepEqual(parseMaterials("").items, []);
});

test("素材声明可序列化回原文，并兼容半角分隔符", () => {
  const text = "角色·林默｜必需｜参考｜1；场景·S1｜可选｜参考｜2";
  const { items } = parseMaterials(text);
  assert.equal(formatMaterials(items), text);
  assert.equal(formatMaterials(parseMaterials("角色·林默|必需|参考|1").items), "角色·林默｜必需｜参考｜1");
});

const MATERIAL_MD = `## 镜头 1
- 时长：5 秒
- 画幅：16:9
- 分辨率：0.5
- 模式：文生 / 单图
- 状态：待生成
- 素材：角色·林默｜必需｜参考｜1；场景·S1｜必需｜参考｜2
- 参考：角色卡·林默；场景卡·S1
- 键：S1

林默站在雨夜站台边缘，右手握紧黄铜钥匙。

## 镜头 2
- 时长：4 秒
- 画幅：9:16
- 分辨率：0.5
- 模式：首帧 / 尾帧
- 状态：待生成
- 素材：无
- 键：S2

列车驶过，灯光扫过玻璃。`;

test("分镜 Markdown 的素材声明与既有表格字段双向同步", () => {
  const shots = parseStoryboard(MATERIAL_MD);
  assert.equal(shots.length, 2);
  assert.deepEqual(shots[0].materials.map((m) => [m.key, m.requirement]), [
    ["char.林默", "必需"],
    ["loc.s1", "必需"],
  ]);
  assert.deepEqual(shots[0].refs.cast, ["林默"], "旧「参考」照旧解析");
  assert.equal(shots[0].key, "S1");
  assert.deepEqual(shots[1].materials, []);

  const md = serializeStoryboard(shots);
  assert.match(md, /- 素材：角色·林默｜必需｜参考｜1；场景·S1｜必需｜参考｜2/);
  assert.match(md, /- 参考：角色卡·林默；场景卡·S1/);
  assert.doesNotMatch(md.split("## 镜头 2")[1], /- 素材：/, "没有素材的镜头不写空声明");

  const again = parseStoryboard(md);
  assert.deepEqual(
    again.map((s) => [s.key, s.materials.map((m) => m.key), s.prompt]),
    shots.map((s) => [s.key, s.materials.map((m) => m.key), s.prompt]),
    "parse → serialize → parse 稳定",
  );
});

test("表格改动写回 MD：素材列接受原文，也接受已解析的列表", () => {
  const viaText = patchStoryboard(MATERIAL_MD, 1, { materials: "道具·钥匙｜可选｜参考｜1" });
  assert.match(viaText.md, /- 素材：道具·钥匙｜可选｜参考｜1/);
  assert.equal(viaText.shots[1].materials[0].key, "prop.钥匙");

  const viaList = patchStoryboard(MATERIAL_MD, 0, { materials: [{ role: "角色", name: "阿默", usage: "参考", order: 1 }] });
  assert.match(viaList.md, /- 素材：角色·阿默｜必需｜参考｜1/, "缺省必需性补成必需");
  assert.equal(viaList.shots[0].key, "S1", "改素材不动镜头键");
});

const CARD_MD = `# 素材卡

| 键 | 类型 | 名称 | 别名 | 锚点 | 视图 | 默认 | 生成 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| char.林默 | 角色 | 林默 | 林默、阿默 | 黑短发、深灰长风衣 | 正、四分之三 | 必需 | 图片：灰底三视图，冷光 |
| prop.钥匙 | 道具 | 黄铜钥匙 | 钥匙 | 铜色发暗 | 特写 | 可选 | 建模：黄铜钥匙 .blend |`;

test("素材卡按 Markdown 表格解析与回写", () => {
  const cards = parseAssetCards(CARD_MD);
  assert.equal(cards.length, 2);
  assert.deepEqual(cards[0].aliases, ["林默", "阿默"]);
  assert.deepEqual(cards[0].views, ["正", "四分之三"]);
  assert.equal(cards[0].requirement, "必需");
  assert.deepEqual(cards[0].generate, { kind: "image", prompt: "灰底三视图，冷光", refKeys: [] });
  assert.equal(cards[1].generate.kind, "model3d");

  const back = parseAssetCards(serializeAssetCards(cards));
  assert.deepEqual(back.map((c) => [c.key, c.role, c.name, c.aliases, c.generate.kind]), [
    ["char.林默", "角色", "林默", ["林默", "阿默"], "image"],
    ["prop.钥匙", "道具", "黄铜钥匙", ["钥匙"], "model3d"],
  ]);
  assert.deepEqual(parseAssetCards("## 镜头 1\n正文"), [], "没有素材卡区块时返回空");
});

test("素材卡归一化会派生键，别名与视图接受字符串", () => {
  const card = normalizeAssetCard({ role: "场景", name: "S1 站台", aliases: "S1、站台", views: "全景/中景" });
  assert.equal(card.key, "loc.s1-站台");
  assert.deepEqual(card.aliases, ["S1", "站台"]);
  assert.deepEqual(card.views, ["全景", "中景"]);
  assert.equal(card.requirement, "必需");
  assert.equal(card.generate, null);
});

test("图像侧车取 size/aspect/megapixels/seed，视频侧车取 size/base_size/seconds/frames/upscaler/audio_mode", () => {
  const image = parseAssetMeta({
    kind: "image",
    created_at: "2026-12-08T14:11:53",
    checkpoint: "minimax-h3-image-int4.safetensors",
    size: "2560x1440",
    aspect: "16:9",
    megapixels: "4mp",
    seed: -1,
    prompt: "灰底三视图",
    params: { image_submode: "standard", ref_images: ["a.png", "b.jpg"] },
  });
  assert.equal(image.size, "2560x1440");
  assert.equal(image.aspect, "16:9");
  assert.equal(image.megapixels, "4mp");
  assert.equal(image.seed, -1);
  assert.equal(seedLabel(image.seed), "随机", "seed=-1 不是身份");
  assert.equal(seedLabel(815623), "815623");
  assert.equal(image.refCount, 2);

  const video = parseAssetMeta({
    kind: "video",
    size: "1792x1056",
    base_size: "928x544",
    upscaler: "seedvr2",
    seconds: 5,
    frames: 124,
    seed: 42,
    params: { video_submode: "multiref", audio_mode: "generate", upscaler: "off" },
  });
  assert.equal(video.baseSize, "928x544");
  assert.equal(video.seconds, 5);
  assert.equal(video.frames, 124);
  assert.equal(video.upscaler, "seedvr2", "顶层 upscaler 优先");
  assert.equal(video.audioMode, "generate");
  assert.equal(video.videoSubmode, "multiref");

  assert.equal(parseAssetMeta("{坏 JSON"), null);
  assert.equal(parseAssetMeta(null), null);
});

test("资产分类按 kind 与扩展名判定，分组与状态筛选可组合", () => {
  assert.equal(assetCategoryOf({ kind: "image" }), "image");
  assert.equal(assetCategoryOf({ kind: "video" }), "video");
  assert.equal(assetCategoryOf({ kind: "model" }), "model3d");
  assert.equal(assetCategoryOf({ path: "outputs/scene_3f9a.blend" }), "model3d", "Blender 场景算建模");
  assert.equal(assetCategoryOf({ path: "outputs/vid.mp4" }), "video");
  assert.equal(assetCategoryOf({ path: "outputs/img.png" }), "image");

  const rows = demoAssets();
  const counts = countAssets(rows);
  assert.deepEqual(Object.keys(ASSET_CATEGORIES), ["model3d", "image", "video"]);
  assert.ok(counts.model3d >= 1 && counts.image >= 1 && counts.video >= 1);
  assert.equal(groupAssets(rows).image.length, counts.image);

  for (const state of ASSET_STATE_FILTERS) {
    assert.ok(
      filterAssets(rows, { state }).every((r) => assetStateOf(r) === state),
      state,
    );
  }
  assert.equal(filterAssets(rows, { category: "video", state: "kept" }).length, 1);
  assert.equal(assetStateOf({ state: "不认识" }), "temp", "未知状态回落为临时");
});

test("素材状态只允许设计文档里的迁移", () => {
  assert.ok(canTransitionAsset("temp", "keep_pending"));
  assert.ok(canTransitionAsset("keep_pending", "kept"));
  assert.ok(canTransitionAsset("keep_pending", "temp"), "取消保留回到临时");
  assert.ok(!canTransitionAsset("kept", "temp"), "已保留是终态");
  assert.ok(!canTransitionAsset("temp", "kept"), "未选目录不能直接算已保留");
  assert.ok(canTransitionAsset("delete_failed", "temp"));
  assert.equal(ASSET_STATES.kept, "已保留");
});

test("资产徽标按分类展示侧车字段", () => {
  const rows = demoAssets();
  const image = rows.find((r) => r.id === "tmp_station");
  assert.deepEqual(assetBadges(image).map((b) => b.label), ["1920x1080", "16:9", "2mp", "种子 815623"]);
  const video = rows.find((r) => r.id === "tmp_shot3up");
  const labels = assetBadges(video).map((b) => b.label);
  assert.ok(labels.includes("1792x1056"));
  assert.ok(labels.includes("基础 928x544"));
  assert.ok(labels.includes("5s"));
  assert.ok(labels.includes("124 帧"));
  assert.ok(labels.includes("超分 seedvr2"));
  assert.ok(labels.includes("音频 generate"));
  const model = rows.find((r) => r.kind === "model");
  assert.deepEqual(assetBadges(model), [], "建模没有侧车字段时不虚构徽标");
});

test("/prod/temp 记录归一化：缺字段降级，租约与失败原因可读", () => {
  const record = {
    id: "tmp_abc12345",
    kind: "video",
    state: "keep_pending",
    media: { path: "D:/tmp/shot.webm", ext: ".webm", size: 2048, digest: "abcdef0123456789" },
    keep: { targetDir: "S:/lib", mediaPath: "S:/lib/shot.webm", digest: "abcdef0123456789" },
    leases: [{ boardId: "b1" }, { boardId: "b2" }],
    attempts: 2,
    lastError: "目标目录不存在",
    job: { engine: "studio", state: "done" },
    meta: { size: "1792x1056" },
    createdAtIso: "2026-12-10T10:00:00",
  };
  const view = assetRecord(record);
  assert.equal(view.id, "tmp_abc12345");
  assert.equal(view.kind, "video");
  assert.equal(view.state, "keep_pending");
  assert.equal(view.name, "shot.webm");
  assert.equal(view.leaseCount, 2);
  assert.equal(view.attempts, 2);
  assert.equal(view.keep.targetDir, "S:/lib");
  assert.equal(formatBytes(2048), "2.0 KB");
  assert.equal(leaseLabel(2), "2 个租约");
  assert.equal(leaseLabel(0), "");

  const bare = assetRecord({ id: "x", media: { path: "C:/a.png" } });
  assert.equal(bare.state, "temp");
  assert.equal(bare.name, "a.png");
  assert.equal(bare.keep, null);
  assert.equal(bare.bytes, 0);
});

test("保留前的状态判断与失败提示按状态/HTTP 码分述", () => {
  assert.equal(canKeepAsset({ id: "a", state: "temp" }), true);
  assert.equal(canKeepAsset({ id: "a", state: "delete_failed" }), true);
  assert.equal(canKeepAsset({ id: "a", state: "keep_pending" }), false);
  assert.equal(canKeepAsset({ id: "a", state: "kept" }), false);
  assert.equal(canKeepAsset({ state: "temp" }), false, "没有编号不能保留");

  const pending = keepHintOf({ id: "a", state: "keep_pending", lastError: "磁盘已满" });
  assert.equal(pending.action, "keep-retry");
  assert.equal(pending.reason, "磁盘已满");
  assert.match(pending.next, /重试保留/);

  const failed = keepHintOf({ id: "b", state: "delete_failed" });
  assert.equal(failed.action, "keep-retry");
  assert.match(failed.reason, /删除失败/);
  assert.match(failed.next, /重试保留/);

  const kept = keepHintOf({ id: "c", state: "kept", keep: { targetDir: "S:/lib" } });
  assert.match(kept.next, /S:\/lib/);
  assert.equal(kept.action, "");

  assert.match(keepErrorMessage(403), /不在已接入的素材库内/);
  assert.match(keepErrorMessage(409, "keep_pending 状态的素材不能保留"), /不允许保留/);
  assert.match(keepErrorMessage(500, "校验失败"), /待归档.*校验失败/);
  assert.match(keepErrorMessage(404), /不存在/);
  assert.match(keepErrorMessage(400, "目标目录不存在"), /目标目录无效.*目标目录不存在/);
  assert.match(keepErrorMessage(0), /画布服务/);
});

test("画布素材索引按路径分类，显式 assetKey 优先", () => {
  assert.equal(assetKindOfPath("a/b/c.png"), "image");
  assert.equal(assetKindOfPath("a/clip.MP4"), "video");
  assert.equal(assetKindOfPath("a/voice.wav"), "audio");
  assert.equal(assetKindOfPath("a/kitchen.blend"), "model");
  assert.equal(assetKindOfPath("a/readme.txt"), "unknown");

  const index = buildMaterialIndex([
    { id: "f1", path: "D:/ref/portrait.png", assetKey: "char.林默" },
    { id: "f2", path: "D:/ref/station.png", assetName: "S1 站台·夜" },
    { id: "f3", path: "D:/ref/notes.txt" },
    { id: "f4" },
  ]);
  assert.deepEqual(
    index.map((entry) => [entry.assetId, entry.name, entry.kind]),
    [
      ["node:f1", "portrait", "image"],
      ["node:f2", "S1 站台·夜", "image"],
    ],
  );
  assert.equal(index[0].key, "char.林默");
  assert.ok(index[0].aliases.includes("portrait"));
});

test("每镜素材按 assetKey 匹配，缺失与类型问题逐条说明", () => {
  const cards = [
    normalizeAssetCard({ key: "char.林默", role: "角色", name: "林默", aliases: ["阿默"] }),
    normalizeAssetCard({ key: "prop.黄铜钥匙", role: "道具", name: "黄铜钥匙" }),
  ];
  const index = buildMaterialIndex([
    { id: "f1", path: "D:/ref/linmo.png", assetKey: "char.林默" },
    { id: "f2", path: "D:/ref/key.blend", assetKey: "prop.黄铜钥匙" },
  ]);
  const shot = {
    materials: parseMaterials(
      "角色·林默｜必需｜参考｜1；道具·黄铜钥匙｜必需｜参考｜2；场景·S1｜可选｜参考｜3",
    ).items,
  };
  const { refs, missing } = resolveShotMaterials(shot, { cards, index });
  assert.deepEqual(
    refs.map((ref) => [ref.assetId, ref.name, ref.requirement]),
    [["node:f1", "林默", "必需"]],
  );
  assert.equal(missing.length, 2);
  assert.equal(missing[0].name, "黄铜钥匙");
  assert.match(missing[0].reason, /类型不兼容（建模）/);
  assert.equal(missing[1].name, "S1");
  assert.equal(missing[1].requirement, "可选");
  assert.match(missing[1].reason, /未找到/);
});

test("显式绑定后的 assetKey 优先于同名，已有 3D 资产可满足模型声明", () => {
  const boundIndex = buildMaterialIndex([
    { id: "unkeyed-a", path: "D:/ref/linmo-a.png" },
    { id: "bound-b", path: "D:/ref/linmo-b.png", assetKey: "char.林默" },
  ]);
  const shot = { materials: parseMaterials("角色·林默｜必需｜参考｜1").items };
  const bound = resolveShotMaterials(shot, { index: boundIndex });
  assert.deepEqual(bound.refs.map((ref) => ref.nodeId), ["bound-b"], "明确绑定的 key 胜出，不再同名歧义");
  assert.equal(bound.missing.length, 0);

  const modelIndex = buildMaterialIndex([
    { id: "m1", path: "D:/ref/keys.blend", assetKey: "model.钥匙" },
  ]);
  const modelShot = { materials: parseMaterials("模型·钥匙｜必需｜模型预览｜1").items };
  const model = resolveShotMaterials(modelShot, { index: modelIndex });
  assert.equal(model.missing.length, 0, "已有 .blend 3D 资产可直接接入，不进入建模缺口");
  assert.equal(model.refs[0].kind, "model");
  assert.equal(model.refs[0].nodeId, "m1");
});

test("素材匹配兼容别名、歧义与单镜参考上限，旧 refs 也能解析", () => {
  const cards = [normalizeAssetCard({ key: "char.林默", role: "角色", name: "林默", aliases: ["阿默"] })];
  const aliasIndex = buildMaterialIndex([
    { id: "f1", path: "D:/ref/linmo.png", assetName: "阿默" },
  ]);
  const aliasShot = { materials: parseMaterials("角色·阿默｜必需｜参考｜1").items };
  assert.deepEqual(
    resolveShotMaterials(aliasShot, { cards, index: aliasIndex }).refs.map((ref) => ref.nodeId),
    ["f1"],
  );

  const dup = buildMaterialIndex([
    { id: "a", path: "D:/a/linmo.png" },
    { id: "b", path: "D:/b/linmo.png" },
  ]);
  const dupShot = { materials: parseMaterials("角色·linmo｜必需｜参考｜1").items };
  const ambiguous = resolveShotMaterials(dupShot, { index: dup });
  assert.equal(ambiguous.refs.length, 0);
  assert.match(ambiguous.missing[0].reason, /多个同名素材/);

  const many = buildMaterialIndex(
    Array.from({ length: 4 }, (_, i) => ({ id: `n${i}`, path: `D:/r/a${i}.png` })),
  );
  const manyShot = {
    materials: parseMaterials(
      [0, 1, 2, 3].map((i) => `道具·a${i}｜必需｜参考｜${i + 1}`).join("；"),
    ).items,
  };
  const capped = resolveShotMaterials(manyShot, { index: many });
  assert.equal(capped.refs.length, 3);
  assert.match(capped.missing[0].reason, /超出单镜参考上限（3）/);

  const legacy = { refs: { cast: ["林默"], scenes: ["S1"], first: "", last: "", extra: [] } };
  assert.deepEqual(
    materialUsesOf(legacy).map((use) => [use.key, use.usage]),
    [
      ["char.林默", "参考"],
      ["loc.s1", "参考"],
    ],
  );
  assert.deepEqual(
    resolveShotMaterials(legacy, { cards, index: aliasIndex }).refs.map((ref) => ref.nodeId),
    ["f1"],
  );
});

test("目标目录拼接与保留成功摘要", () => {
  assert.equal(targetDirOf("S:/lib", ""), "S:/lib");
  assert.equal(targetDirOf("S:/lib/", "/shots/"), "S:/lib/shots");
  assert.equal(targetDirOf("S:\\lib", "shots"), "S:\\lib/shots");
  assert.equal(targetDirOf("", "a"), "/a");

  const summary = keepSummaryOf({
    id: "tmp_x",
    state: "kept",
    media: { path: "D:/tmp/a.png", digest: "0123456789abcdef" },
    keep: { targetDir: "S:/lib", mediaPath: "S:/lib/a.png", digest: "0123456789abcdef" },
  });
  assert.deepEqual(summary, {
    targetPath: "S:/lib/a.png",
    targetDir: "S:/lib",
    digest: "0123456789abcdef",
    state: "kept",
  });
});
