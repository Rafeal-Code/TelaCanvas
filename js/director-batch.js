// A run lasts until approval is needed, the user stops it or the cut is exported.
// Only the serializable batch on the story node survives between runs.
import { createNode, isPic } from "./board-graph.js";
import { normalizeText } from "./consistency.js";
import { setTakeVerdict } from "./takes.js";

export function shotRecord(n, id, getNode) {
  return getNode(id) || n.targets?.find((t) => t.id === id);
}

export function childrenOf(n, getNode) {
  return (n.shots || [])
    .map((id) => shotRecord(n, id, getNode))
    .filter((s) => s && getNode(s.video));
}

// Poll recovery and an awaited render may both report completion. Only the
// matching output in a generation phase can advance, and only once.
export function advanceOutput(job, id) {
  if (!job || !id || job.output !== id) return false;
  if (job.phase === "video") job.phase = "review";
  else if (job.phase === "hd") job.phase = "reviewHD";
  else return false;
  return true;
}

export function startBatch(n, getNode, p, brief, source) {
  if (p.hasAnyBatchOrJob()) {
    throw Error("请先结束其他批次或等待当前任务完成");
  }
  const existingShots = childrenOf(n, getNode);
  if (!brief() && !existingShots.length && !n.links.length) {
    throw Error("请先写创意或导入分镜");
  }
  const selectedShots = existingShots.filter((s) => !s.skip);
  if (n.shots?.length && !selectedShots.length) {
    throw Error("请勾选至少一个镜头");
  }
  if (
    !p.confirm(
      "启动本次托管？" +
        (selectedShots.length
          ? `将依次重新生成 ${selectedShots.length} 镜`
          : "将根据创意生成最多 8 镜") +
        (n.hd ? "，并进行超分" : "") +
        "。请保持此画布打开，模型调用和生成可能消耗较长时间。",
    )
  ) {
    return;
  }
  if (
    n.shots?.length &&
    source &&
    n.splitText !== source &&
    !p.confirm(
      "分镜文稿已有改动，本次仍以画布上的镜头节点为准。继续吗？如需使用新稿请先重新拆分。",
    )
  ) {
    return;
  }
  n.batch = {
    phase: selectedShots.length ? "video" : n.md || n.script ? "board" : "script",
    queue: selectedShots.map((s) => s.id),
    index: 0,
    done: [],
    audit: [],
    hd: n.hd,
    review: n.reviewAI,
    shotGate: n.shotGate ?? true,
    cutGate: n.cutGate ?? true,
  };
  p.draw();
  return true;
}

// 接镜：取上一镜尾帧 → 建 file 节点 → 放在 video.links 首位（images[0] 即首帧）。
async function attachChainFrame({ board, n, job, shot, video, getNode, p, label, check }) {
  const textId = shot.source || shot.id;
  const refs = (shot.refs || []).filter((id) => isPic(getNode(id)));
  const manual = (video.links || []).filter(
    (id) =>
      id !== textId &&
      !refs.includes(id) &&
      isPic(getNode(id)) &&
      getNode(id)?.msg !== "上一镜尾帧",
  );
  const fallback = (reason) => {
    video.links = [textId, ...refs, ...manual];
    video.p.video_submode = refs.length + manual.length ? "multiref" : "standard";
    const msg = `${reason}，已退回${refs.length + manual.length ? "多参考" : "标准模式"}`;
    p.setNote(n, `${label} ${msg}`);
    return msg;
  };
  const scene = (x) => normalizeText(x?.sceneId);
  const prevShot = job.index > 0 ? getNode(job.queue[job.index - 1]) : null;
  if (scene(shot) && scene(prevShot) && scene(shot) !== scene(prevShot)) {
    return fallback(`换场首镜（${shot.sceneId}）不继承上一镜尾帧`);
  }
  const prev = getNode(job.done.at(-1));
  if (!prev?.path || !prev.completed) {
    return fallback("上一镜未完成，无法取尾帧");
  }
  if (!p.extractFrame) {
    return fallback("未配置取帧接口");
  }
  let frame;
  try {
    frame = await p.extractFrame(prev.path, 0.98);
  } catch (e) {
    check();
    return fallback(`取尾帧失败（${e.message}）`);
  }
  check();
  if (!frame?.path) {
    return fallback("取尾帧失败（无输出）");
  }
  let node = board.nodes.find(
    (x) => x.k === "file" && x.path === frame.path && x.msg === "上一镜尾帧",
  );
  if (!node) {
    node = createNode("file", video.x - 180, video.y + 300, [], p.uid);
    board.nodes.push(node);
  }
  Object.assign(node, {
    path: frame.path,
    url: frame.url || node.url || "",
    msg: "上一镜尾帧",
  });
  video.links = [node.id, textId];
  video.p.video_submode = "fl2va";
  p.setNote(n, `${label} 已接上一镜尾帧作为首帧`);
  return "已接上一镜尾帧";
}

function currentShot({ n, getNode }, job) {
  const shot = shotRecord(n, job.queue[job.index], getNode);
  const video = getNode(shot?.video);
  if (!video || video.k !== "video" || !video.links.includes(shot.source || shot.id)) {
    throw Error("镜头或视频节点已更改，请重新选择");
  }
  const label = `${shot.shot} · ${job.index + 1}/${job.queue.length}`;
  return { shot, video, label };
}

async function runStageNode({ p, getNode, check, signal }, job, node) {
  if (node.job || node.submissionId || node.busy) throw Error("节点不可用，请检查任务");
  node.completed = false;
  node.managed = true;
  try {
    await p.runNode(node.id);
    check();
    if (!node.job && !node.completed) throw Error(node.msg || "任务未提交");
    while (node.job) {
      await p.sleep(p.pollIntervalMs ?? 850, signal);
      check();
      if (getNode(node.id) !== node) throw Error("生成节点已变化");
    }
    if (!node.completed || !node.path) throw Error(node.msg || "未获得视频");
    advanceOutput(job, node.id);
  } finally {
    if (!node.job && !node.submissionId) delete node.managed;
  }
}

async function generateVideo(ctx, job, { shot, video, label }) {
  const { n, board, getNode, p, check } = ctx;
  job.output = video.id;
  let note = label + " 正在生成";
  if (n.chainMode && job.index > 0) {
    const message = await attachChainFrame({ board, n, job, shot, video, getNode, p, label, check });
    check();
    note += " · " + message;
  } else if (n.chainMode) {
    const manual = video.links.some(
      (id) => id !== (shot.source || shot.id) && !shot.refs?.includes(id) && isPic(getNode(id)),
    );
    if (!manual) video.p.video_submode = shot.refs?.length ? "multiref" : "standard";
  }
  p.setNote(n, note);
  await runStageNode(ctx, job, video);
}

async function upscale(ctx, job, { video, label }) {
  const { board, n, p } = ctx;
  let hd = board.nodes.find((x) => x.k === "seedvr" && x.links.length === 1 && x.links[0] === video.id);
  if (!hd) {
    hd = createNode("seedvr", video.x + 490, video.y, [video.id], p.uid);
    board.nodes.push(hd);
    p.draw();
  }
  job.output = hd.id;
  p.setNote(n, label + " 正在超分");
  await runStageNode(ctx, job, hd);
}

async function reviewShot({ getNode, p, review, check }, job, { shot, video, label }) {
  const target = getNode(job.output);
  if (!target?.path) throw Error("产出节点已删除或缺少视频文件，请重新生成该镜头");
  const beforeHD = job.phase === "review" && job.hd;
  let verdict;
  if (job.review) {
    const text = video.last?.prompt || getNode(shot.source || shot.id)?.text || "检查画面";
    const number = Number(String(shot.shot || "").match(/\d+/)?.[0]) || 1;
    try {
      verdict = await review(text, number, target.path);
      if (typeof verdict?.reason !== "string" || !verdict.reason.trim()) throw Error("缺少意见");
    } catch (e) {
      check();
      verdict = { status: "待审", reason: e.message };
    }
    check();
    target.audit = `${verdict.status} · ${verdict.reason}`;
    setTakeVerdict(target, target.take, verdict.status);
    job.audit.push(`${label} ${target.audit}`);
    target.msg = target.audit;
    p.updateNodeStatus(target);
  }
  job.phase = beforeHD ? "hd" : "next";
  if (job.shotGate || target.gate || (verdict && verdict.status !== "通过")) {
    return `${label} 请检查${target.k === "seedvr" ? "超分" : "视频"}。${verdict ? target.audit : ""} 可手动重做，批准后继续。`;
  }
}

function buildCut({ board, n, p }, job) {
  const cut = createNode("cut", Math.max(...board.nodes.map((a) => a.x)) + 560, n.y, job.done, p.uid);
  board.nodes.push(cut);
  job.cut = cut.id;
  job.phase = "export";
  p.draw();
  if (job.cutGate) {
    p.jump(cut);
    return "剪辑台已就绪，可修改顺序和入出点。返回创作节点批准导出。";
  }
}

async function exportCut({ getNode, n, check, p }, job) {
  const cut = getNode(job.cut);
  if (!cut) throw Error("剪辑节点已删除");
  await p.renderCut(cut, check);
  check();
  n.auditLog = job.audit;
  delete n.batch;
  p.setNote(n, "成片已导出 · " + cut.path);
  p.draw();
  p.jump(cut);
}

function advanceShot(job, target) {
  if (!target?.path || target.job || target.submissionId || !target.completed) {
    throw Error("请先完成该镜头");
  }
  job.done.push(job.output);
  job.index++;
  job.phase = job.index === job.queue.length ? "edit" : "video";
}

export async function runBatch(ctx) {
  const { n, getNode, check, p } = ctx;
  const job = n.batch;
  if (job.selecting) {
    const ids = childrenOf(n, getNode).filter((s) => !s.skip).map((s) => s.id);
    if (!ids.length) throw Error("请选择镜头");
    job.queue = ids;
    delete job.selecting;
  }
  delete job.wait;

  while (n.batch === job) {
    check();
    let wait;
    switch (job.phase) {
      case "script":
        await ctx.prepareScript();
        check();
        job.phase = "board";
        p.draw();
        if (n.scriptGate ?? true) wait = "请审阅剧本，可直接编辑，批准后生成分镜";
        break;
      case "board":
        await ctx.prepareBoard();
        check();
        job.queue = [...n.shots];
        job.phase = "video";
        if (n.scriptGate ?? true) {
          job.selecting = true;
          wait = "分镜已拆好。检查、勾选并调整顺序后批准。";
        }
        break;
      case "video":
        await generateVideo(ctx, job, currentShot(ctx, job));
        break;
      case "hd":
        await upscale(ctx, job, currentShot(ctx, job));
        break;
      case "review":
      case "reviewHD":
        wait = await reviewShot(ctx, job, currentShot(ctx, job));
        break;
      case "next":
        currentShot(ctx, job);
        advanceShot(job, getNode(job.output));
        break;
      case "edit":
        wait = buildCut(ctx, job);
        break;
      case "export":
        return exportCut(ctx, job);
      default:
        throw Error("请结束旧批次并重试");
    }
    check();
    if (wait) {
      job.wait = wait;
      p.setNote(n, wait);
      p.draw();
      if (job.phase === "next" || job.phase === "hd") p.jump(getNode(job.output));
      else if (job.phase !== "export") p.jump(n);
      return;
    }
    p.save();
  }
}
