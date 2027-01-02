import { describe, expect, it } from 'vitest';
import type { Json } from './contract';
import type { CanvasDocument, CanvasNode } from './graph';
import { choosePort, connect, createDocument, createNode, parseDocument, videoInPortsForMode } from './graph';
import { compileNode } from './recipes';
import { CZX15_KNOTS, PIKA_6STEP_KNOTS, installedAccelOf, loraFamilyOfFile, recipeByParams, recipeAvailable, recipeRequirementMissed, recipesFor, recipeSteps, STUDIO_RECIPES } from './studio-recipes';

const IMG = (name: string) => ({ path: `E:/p/${name}.png`, kind: 'image' as const });

function node(type: CanvasNode['type'], id: string, patch?: Record<string, unknown>): CanvasNode {
  const base = createNode(type, { x: 0, y: 0 });
  return { ...base, id, data: { ...base.data, ...(patch ?? {}) } } as CanvasNode;
}

function imgNode(id: string): CanvasNode {
  const n = node('image', id);
  return { ...n, data: { ...n.data, source: IMG(id) } } as CanvasNode;
}

function vidNode(id: string): CanvasNode {
  const n = node('video', id);
  return { ...n, data: { ...n.data, source: { path: `E:/p/${id}.mp4`, kind: 'video' as const } } } as CanvasNode;
}

function docOf(nodes: CanvasNode[], edges: Array<[string, string, string]> = []): CanvasDocument {
  const doc = createDocument('t');
  doc.nodes = nodes;
  doc.edges = edges.map(([s, t, h], i) => ({ id: `e${i}`, source: s, sourceHandle: 'out', target: t, targetHandle: h }));
  return doc;
}

describe('videoInPortsForMode / choosePort by workflow mode', () => {
  it('maps each explicit mode to only the slots that workflow actually reads', () => {
    expect(videoInPortsForMode('refs')).toEqual(['prompt', 'ref']);
    expect(videoInPortsForMode('first')).toEqual(['prompt', 'first']);
    expect(videoInPortsForMode('firstlast')).toEqual(['prompt', 'first', 'last']);
    expect(videoInPortsForMode('text')).toEqual(['prompt']);
    expect(videoInPortsForMode('auto')).toEqual(['prompt', 'first', 'last', 'ref']);
  });

  it('dropping images onto a multi-reference node goes straight to 参考, never 首帧/尾帧', () => {
    const d = docOf([imgNode('a'), imgNode('b'), node('video.gen', 'v', { mode: 'refs' })]);
    expect(choosePort(d, 'a', 'v')).toMatchObject({ ok: true, portId: 'ref' });
    const c = connect(d, 'a', 'v', 'ref');
    if (c.ok) d.edges.push(c.edge);
    expect(choosePort(d, 'b', 'v')).toMatchObject({ ok: true, portId: 'ref' });
  });

  it('dropping an image onto 文生视频 explains that this mode does not take images, while 首帧 mode ignores 尾帧', () => {
    const textDoc = docOf([imgNode('a'), node('text', 't'), node('video.gen', 'v', { mode: 'text', prompt: 'x' })]);
    const r = choosePort(textDoc, 'a', 'v');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('文生视频');
    expect(choosePort(textDoc, 't', 'v')).toMatchObject({ ok: true, portId: 'prompt' });

    const firstDoc = docOf([imgNode('a'), imgNode('b'), node('video.gen', 'v', { mode: 'first' })]);
    const rl = choosePort(firstDoc, 'b', 'v');
    expect(rl.ok).toBe(true);
    if (rl.ok) expect(rl.portId).toBe('first');
  });

  it('parseDocument keeps existing edges on hidden ports so switching modes never destroys wires', () => {
    const doc = docOf([imgNode('a'), node('video.gen', 'v', { mode: 'refs', prompt: 'hi' })], [['a', 'v', 'in:first']]);
    const parsed = parseDocument(JSON.parse(JSON.stringify(doc)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.doc.edges).toHaveLength(1);
    expect(parsed.doc.edges[0]?.targetHandle).toBe('in:first');
  });

  it('a wire named explicitly is refused for a port the chosen mode will not read, the same as choosePort', () => {
    const refs = docOf([imgNode('a'), node('video.gen', 'v', { mode: 'refs', prompt: 'x' })]);
    const refused = connect(refs, 'a', 'v', 'first');
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.reason).toContain('多参考');
    expect(connect(refs, 'a', 'v', 'ref').ok).toBe(true);
    // The automatic mode keeps every port, and a prompt is welcome in every mode.
    const auto = docOf([imgNode('a'), node('text', 't'), node('video.gen', 'v', { prompt: 'x' })]);
    expect(connect(auto, 'a', 'v', 'first').ok).toBe(true);
    expect(connect(auto, 't', 'v', 'prompt').ok).toBe(true);
  });
});

describe('video.gen last_frame and warnings per mode', () => {
  it('explicit 首帧 mode never sends a wired 尾帧 as last_frame, and warns about it and extra refs', () => {
    const doc = docOf(
      [imgNode('f'), imgNode('l'), imgNode('r'), node('video.gen', 'v', { mode: 'first', prompt: 'run' })],
      [['f', 'v', 'in:first'], ['l', 'v', 'in:last'], ['r', 'v', 'in:ref:0']],
    );
    const res = compileNode(doc, 'v');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.plan.kind).toBe('tela');
    if (res.plan.kind !== 'tela') return;
    expect(res.plan.params.first_frame).toBeDefined();
    expect(res.plan.params.last_frame).toBeUndefined();
    expect(res.plan.params.ref_items).toBeUndefined();
    expect(res.warnings.some((w) => w.message.includes('首帧') && w.message.includes('尾帧'))).toBe(true);
    expect(res.warnings.some((w) => w.message.includes('参考图不会用到'))).toBe(true);
  });

  it('首尾帧 mode sends last_frame; 多参考 hides/ignores first & last with a warning and never leaks them into params', () => {
    const fl = docOf(
      [imgNode('f'), imgNode('l'), node('video.gen', 'v', { mode: 'firstlast', prompt: 'x' })],
      [['f', 'v', 'in:first'], ['l', 'v', 'in:last']],
    );
    const r1 = compileNode(fl, 'v');
    if (r1.ok && r1.plan.kind === 'tela') {
      expect(r1.plan.params.last_frame).toBeDefined();
      expect(r1.plan.params.video_submode).toBe('fl2va');
    } else throw new Error('expected ok fl');

    const mr = docOf(
      [imgNode('f'), imgNode('r'), node('video.gen', 'v', { mode: 'refs', prompt: 'x' })],
      [['f', 'v', 'in:first'], ['r', 'v', 'in:ref:0']],
    );
    const r2 = compileNode(mr, 'v');
    if (r2.ok && r2.plan.kind === 'tela') {
      expect(r2.plan.params.video_submode).toBe('multiref');
      expect(r2.plan.params.first_frame).toBeUndefined();
      expect(r2.plan.params.ref_items).toHaveLength(1);
      expect(r2.warnings.some((w) => w.message.includes('首帧 / 尾帧不会用到'))).toBe(true);
    } else throw new Error('expected ok multiref');
  });
});

describe('samplingParams: defaults untouched, overrides pass expert_override', () => {
  it('default params carry no steps / sampler / cfg / expert_override pollution', () => {
    const doc = docOf([imgNode('a'), node('image.gen', 'ig', { prompt: 'cat' }), node('video.gen', 'vg', { prompt: 'run' })]);
    const r1 = compileNode(doc, 'ig');
    const r2 = compileNode(doc, 'vg');
    if (!r1.ok || r1.plan.kind !== 'tela' || !r2.ok || r2.plan.kind !== 'tela') throw new Error('expected tela plans');
    for (const p of [r1.plan.params, r2.plan.params]) {
      expect(p.steps).toBeUndefined();
      expect(p.sampler).toBeUndefined();
      expect(p.cfg).toBeUndefined();
      expect(p.expert_override).toBeUndefined();
    }
    expect(r1.plan.params.lora).toBe('none');
    expect(r2.plan.params.lora).toBe('auto');
  });

  it('custom steps / sampler / cfg emit expert_override and keep LoRA auto unless disabled', () => {
    const vg = node('video.gen', 'vg', { prompt: 'dance', mode: 'refs', steps: 12, sampler: 'euler' });
    const doc = docOf([imgNode('a'), vg], [['a', 'vg', 'in:ref:0']]);
    const r = compileNode(doc, 'vg');
    if (!r.ok || r.plan.kind !== 'tela') throw new Error('expected ok');
    expect(r.plan.params.steps).toBe(12);
    expect(r.plan.params.sampler).toBe('euler');
    expect(r.plan.params.expert_override).toBe(true);
    expect(r.plan.params.lora).toBe('auto');
    expect(r.plan.params.ref_items).toHaveLength(1);

    vg.data = { ...vg.data, loraMode: 'none' } as CanvasNode['data'];
    const r2 = compileNode(doc, 'vg');
    if (!r2.ok || r2.plan.kind !== 'tela') throw new Error('expected ok');
    expect(r2.plan.params.lora).toBe('none');
  });

  it('loraMode none alone turns LoRA off without forcing expert_override; image.gen supports steps + cfg', () => {
    const sw = node('swap', 's', { prompt: '', loraMode: 'none' });
    const doc = docOf([vidNode('v'), imgNode('r'), sw, node('image.gen', 'ig', { prompt: 'cat', steps: 24, cfg: 3 })], [
      ['v', 's', 'in:guide'],
      ['r', 's', 'in:role'],
    ]);
    const rs = compileNode(doc, 's');
    if (!rs.ok || rs.plan.kind !== 'tela') throw new Error('expected swap ok');
    expect(rs.plan.params.lora).toBe('none');
    expect(rs.plan.params.expert_override).toBeUndefined();

    const ri = compileNode(doc, 'ig');
    if (!ri.ok || ri.plan.kind !== 'tela') throw new Error('expected image ok');
    expect(ri.plan.params.steps).toBe(24);
    expect(ri.plan.params.cfg).toBe(3);
    expect(ri.plan.params.expert_override).toBe(true);
    expect(ri.plan.params.lora).toBe('none');
  });

  it('parseDocument fills sampling defaults on legacy nodes and preserves custom ones', () => {
    const doc = createDocument('legacy');
    doc.nodes = [
      { id: 'old', type: 'video.gen', position: { x: 0, y: 0 }, data: { type: 'video.gen', prompt: 'x' } as never },
      { id: 'new', type: 'video.gen', position: { x: 0, y: 0 }, data: { type: 'video.gen', prompt: 'y', steps: 16, sampler: 'lcm', loraMode: 'none' } as never },
    ];
    const parsed = parseDocument(JSON.parse(JSON.stringify(doc)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.doc.nodes[0]?.data).toMatchObject({ steps: 0, sampler: 'auto', cfg: 1, loraMode: 'auto', recipe: '' });
    expect(parsed.doc.nodes[1]?.data).toMatchObject({ steps: 16, sampler: 'lcm', loraMode: 'none' });
  });
});

function telaParams(doc: CanvasDocument, id: string): Record<string, Json> {
  const r = compileNode(doc, id);
  if (!r.ok || r.plan.kind !== 'tela') throw new Error(`expected tela plan for ${id}: ${JSON.stringify(r)}`);
  return r.plan.params;
}

describe('Studio named recipes (node field recipe)', () => {
  it('sends the video recipes exactly as Studio\'s preset workshop does, and never sets expert_override', () => {
    const doc = docOf([node('video.gen', 'vg', { prompt: 'run', recipe: 'native25' })]);
    expect(telaParams(doc, 'vg')).toMatchObject({ lora: 'none', sampler: 'euler', steps: 25, step_cache: 'tea', spark_mode: 'on' });

    const czx = { ...doc, nodes: [{ ...doc.nodes[0], data: { ...doc.nodes[0].data, recipe: 'czx15' } } as CanvasNode] };
    expect(telaParams(czx, 'vg')).toMatchObject({ lora: 'none', sampler: 'euler', steps: 15, knots: CZX15_KNOTS, spark_mode: 'on', spark_tau: 1.3, spark_warmup: 0.2, spark_min_rows: 12288 });
    expect(CZX15_KNOTS.split(',')).toHaveLength(16);

    const pika = { ...doc, nodes: [{ ...doc.nodes[0], data: { ...doc.nodes[0].data, recipe: 'pika6' } } as CanvasNode] };
    expect(telaParams(pika, 'vg')).toMatchObject({ lora: 'auto_pika', sampler: 'lcm', knots: PIKA_6STEP_KNOTS, spark_mode: 'on' });
    expect(telaParams(pika, 'vg').steps).toBeUndefined();

    const lx = { ...doc, nodes: [{ ...doc.nodes[0], data: { ...doc.nodes[0].data, recipe: 'lightx2v8' } } as CanvasNode] };
    expect(telaParams(lx, 'vg')).toMatchObject({ lora: 'auto_lightx2v', sampler: 'euler', steps: 8, shift: '6/3' });

    const dwd = { ...doc, nodes: [{ ...doc.nodes[0], data: { ...doc.nodes[0].data, recipe: 'pih3_dwd' } } as CanvasNode] };
    expect(telaParams(dwd, 'vg')).toMatchObject({ lora: 'none', sampler: 'piflow', steps: 4, dwd_adapter: 'auto_pih3', window_mode: 'off', dit_quant: 'int8' });

    for (const p of [telaParams(doc, 'vg'), telaParams(czx, 'vg'), telaParams(pika, 'vg'), telaParams(lx, 'vg'), telaParams(dwd, 'vg')]) expect(p.expert_override).toBeUndefined();
  });

  it('a recipe replaces the hand-set values instead of mixing with them', () => {
    const doc = docOf([node('video.gen', 'vg', { prompt: 'run', recipe: 'native25', steps: 6, sampler: 'lcm', loraMode: 'auto' })]);
    expect(telaParams(doc, 'vg')).toMatchObject({ lora: 'none', sampler: 'euler', steps: 25 });
  });

  it('the 4K poster recipe keeps H3-Image and adds the RelayVSR pass; the other image knobs stay the node\'s own', () => {
    const doc = docOf([node('image.gen', 'ig', { prompt: 'cat', megapixels: '2mp', recipe: 'image_poster' })]);
    const p = telaParams(doc, 'ig');
    expect(p).toMatchObject({ lora: 'none', checkpoint: 'auto', megapixels: '2mp', upscaler: 'relayvsr', upscaler_scale: 2 });
    expect(p.steps).toBeUndefined();
  });

  it('an unknown id, or a recipe meant for another node type, falls back to the plain values', () => {
    const stale = docOf([node('video.gen', 'vg', { prompt: 'run', recipe: 'nope', steps: 8 })]);
    expect(telaParams(stale, 'vg')).toMatchObject({ lora: 'auto', steps: 8, expert_override: true });
    const wrongType = docOf([node('image.gen', 'ig', { prompt: 'cat', recipe: 'native25' })]);
    expect(telaParams(wrongType, 'ig').steps).toBeUndefined();
  });

  it('recipesFor lists what each node may pick, and the DWD recipe is withheld from 多参考', () => {
    expect(recipesFor('image.gen').map((r) => r.id)).toEqual(['image_poster']);
    expect(recipesFor('video.gen').map((r) => r.id)).toContain('native25');
    expect(recipesFor('video.gen', 'refs').map((r) => r.id)).not.toContain('pih3_dwd');
    expect(recipesFor('video.gen', 'refs').map((r) => r.id)).toEqual(expect.arrayContaining(['pika6', 'lightx2v8', 'anyflow6']));
    expect(recipesFor('shots').map((r) => r.id)).toEqual(['lightx2v8', 'anyflow6']);
    expect(recipesFor('extend').map((r) => r.id)).toEqual(['lightx2v8']);
    expect(recipesFor('swap')).toEqual([]);
    // Every recipe has the fields the picker row needs, and unique ids.
    expect(new Set(STUDIO_RECIPES.map((r) => r.id)).size).toBe(STUDIO_RECIPES.length);
    for (const r of STUDIO_RECIPES) expect([r.name, r.blurb, r.tags.length]).toEqual([expect.any(String), expect.any(String), expect.any(Number)]);
  });

  it('recipeByParams reads a compiled plan back to its recipe for display', () => {
    const doc = docOf([node('video.gen', 'vg', { prompt: 'run', recipe: 'anyflow6' })]);
    expect(recipeByParams('video', telaParams(doc, 'vg'))?.id).toBe('anyflow6');
    expect(recipeByParams('video', { lora: 'auto' })).toBeUndefined();
    expect(recipeByParams('video', { lora: 'none', sampler: 'euler', steps: 25 })).toBeUndefined();
  });

  it('recipeRequirementMissed explains, in plain words, when Studio could not set the recipe up as named', () => {
    const by = (id: string) => STUDIO_RECIPES.find((r) => r.id === id)!;
    const ran = (lora: string, loraFamily: string, dwdAdapter = '') => ({ lora, loraFamily, dwdAdapter });
    // Set up as named: nothing to say. Checked against what this machine really resolved.
    expect(recipeRequirementMissed(by('czx15'), ran('', 'none'))).toBeUndefined();
    expect(recipeRequirementMissed(by('lightx2v8'), ran('minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors', 'lightx2v'))).toBeUndefined();
    expect(recipeRequirementMissed(by('pika6'), ran('pika_h3_flex_ref2va_v1_bf16.safetensors', 'pika'))).toBeUndefined();
    expect(recipeRequirementMissed(by('image_poster'), ran('', 'none'))).toBeUndefined();

    // AnyFlow2 not installed: Studio falls back to no LoRA at all and would run 6 bare steps.
    const any = recipeRequirementMissed(by('anyflow6'), ran('none', 'none'))!;
    expect(any).toContain('AnyFlow2 6 步均衡');
    expect(any).toContain('没装 AnyFlow2 加速 LoRA');
    expect(any).toContain('硬跑 6 步');
    // Pika on a first-frame line where only the Ref2VA Pika exists: another family stands in.
    const pika = recipeRequirementMissed(by('pika6'), ran('minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors', 'lightx2v'))!;
    expect(pika).toContain('找不到适配这条线路的 Pika 加速 LoRA');
    expect(pika).toContain('LightX2V 顶替');
    // The 4-step LightX2V recipe resolved to the 8-step file.
    expect(recipeRequirementMissed(by('lightx2v4'), ran('minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors', 'lightx2v'))).toContain('4 步版');
    expect(recipeRequirementMissed(by('lightx2v4'), ran('minimax_h3_fl2v_turbo_4step_comfyui_bf16.safetensors', 'lightx2v'))).toBeUndefined();
    // The DWD recipe without its adapter.
    expect(recipeRequirementMissed(by('pih3_dwd'), ran('', 'none'))).toContain('没装 pi-H3 免解码适配器');
    expect(recipeRequirementMissed(by('pih3_dwd'), ran('', 'none', 'pih3_dwd.safetensors'))).toBeUndefined();

    // Steps come from the step field, or from the sigma curve when there is none.
    expect(recipeSteps(by('native25'))).toBe(25);
    expect(recipeSteps(by('pika6'))).toBe(6);
  });

  it('knows which recipes this machine can actually run, from the LoRA list Studio reports', () => {
    const by = (id: string) => STUDIO_RECIPES.find((r) => r.id === id)!;
    // This machine's real list: Pika only for 多参考, LightX2V 8-step only for 首帧, a style LoRA, no DWD adapter.
    const installed = installedAccelOf(
      [
        { filename: 'pika_h3_flex_ref2va_v1_bf16.safetensors', role: 'ref2va', is_dwd_adapter: false },
        { filename: 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors', role: 'fl2va', is_dwd_adapter: false },
        { filename: 'minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors', role: 'fl2va', is_dwd_adapter: false },
        { filename: 'TaoMate-H3-3step-ComfyUI.safetensors', role: 'ref2va', is_dwd_adapter: false },
      ],
      [],
    );
    expect(installed).toEqual({ loras: ['fl2va:lightx2v', 'ref2va:pika'], dwdAdapter: false });
    expect(loraFamilyOfFile('minimax_h3_lightx2v_4step_fl2v_comfyui.safetensors')).toBe('lightx2v');
    expect(loraFamilyOfFile('pika_h3_flex_8step_ref2va.safetensors')).toBe('pika_8step');
    expect(loraFamilyOfFile('anyflow2_h3_t2v_v2.safetensors')).toBe('anyflow2');
    expect(loraFamilyOfFile('none')).toBe('none');

    const can = (id: string, nodeType: 'video.gen' | 'shots' | 'extend' | 'image.gen', mode?: 'refs' | 'first' | 'text') =>
      recipeAvailable(by(id), nodeType, mode, installed);
    // 多参考 line: the bare-model recipes and Pika 6 run; everything needing another LoRA is marked missing.
    expect(can('czx15', 'video.gen', 'refs')).toBe(true);
    expect(can('pika6', 'video.gen', 'refs')).toBe(true);
    expect(can('lightx2v8', 'video.gen', 'refs')).toBe(false);
    expect(can('anyflow6', 'video.gen', 'refs')).toBe(false);
    expect(can('pika8', 'video.gen', 'refs')).toBe(false);
    // 首帧 line: LightX2V 8 runs, Pika does not, and the 4-step variant is not the 8-step file.
    expect(can('lightx2v8', 'video.gen', 'first')).toBe(true);
    expect(can('lightx2v4', 'video.gen', 'first')).toBe(false);
    expect(can('pika6', 'video.gen', 'first')).toBe(false);
    expect(can('pih3_dwd', 'video.gen', 'first')).toBe(false);
    expect(recipeAvailable(by('pih3_dwd'), 'video.gen', 'first', { ...installed, dwdAdapter: true })).toBe(true);
    // Other nodes and the "not reported yet" case.
    expect(can('lightx2v8', 'extend', 'first')).toBe(true);
    expect(can('anyflow6', 'shots', 'refs')).toBe(false);
    expect(can('image_poster', 'image.gen')).toBe(true);
    expect(recipeAvailable(by('anyflow6'), 'video.gen', 'refs', null)).toBeNull();
    expect(recipeAvailable(by('pika6'), 'video.gen', undefined, installed)).toBeNull();
  });
});
