export function wirePath(left, top, x, y, bend = Math.max(55, Math.abs(x - left) * 0.5)) {
  return `M${left} ${top} C${left + bend} ${top} ${x - bend} ${y} ${x} ${y}`;
}

// Preserve path elements and their animation during a drag. Update geometry
// by position in the ordered edge list. The temporary wire always comes last.
// A target may name the collection port it leaves from; the port's own top
// offset keeps every wire attached to its row instead of the card center.
export function createWireRenderer(svg) {
  const paths = [];
  return function render(nodes, element, busy, pending) {
    const sources = new Map(nodes.map(node => [node.id, node]));
    const curves = [];
    // Measure on screen so padding and canvas zoom cancel out, then convert
    // back to board units with the card's scale ratio.
    const dotOffset = (card, dot) => {
      if (!dot) return card.offsetHeight / 2;
      const box = card.getBoundingClientRect();
      const spot = dot.getBoundingClientRect();
      const scale = card.offsetHeight ? box.height / card.offsetHeight : 1;
      return scale ? (spot.top + spot.height / 2 - box.top) / scale : card.offsetHeight / 2;
    };
    const portOffset = (card, port) =>
      dotOffset(card, port
        ? card.querySelector(`[data-port-id="${port}"]`)
        : card.querySelector(".deskPort.out"));
    function curve(source, x, y, live = false, port = "") {
      const card = element(source);
      const top = source.y + portOffset(card, port);
      curves.push({
        d: wirePath(source.x + card.offsetWidth, top, x, y),
        live: Boolean(live),
      });
    }
    for (const target of nodes) {
      if (!target.links.length) continue;
      const card = element(target);
      if (!card) continue;
      // 创作台卡片有自己的圆形输入端口：线头落在端口圆心上，缩放/调整尺寸后仍对齐。
      const y = target.y + dotOffset(card, card.querySelector(".deskPort.in"));
      for (const id of target.links) {
        const source = sources.get(id);
        if (source && element(source)) {
          curve(source, target.x, y, busy(target) || busy(source), target.port || "");
        }
      }
    }
    if (pending && pending.x != null && element(pending.n)) {
      const {n,x,y} = pending;
      if (pending.reverse) {
        curves.push({ d: wirePath(x, y, n.x, n.y + dotOffset(element(n), element(n).querySelector(".deskPort.in")), 70), live: false });
      } else {
        curve(n, x, y, false, pending.port || "");
      }
    }

    // Finish all layout reads before changing any SVG attributes.
    while (paths.length > curves.length) {
      const {base, flow} = paths.pop();
      base.remove();
      flow.remove();
    }
    for (const [i, curve] of curves.entries()) {
      if (!paths[i]) {
        const base = document.createElementNS("http://www.w3.org/2000/svg", "path");
        const flow = document.createElementNS("http://www.w3.org/2000/svg", "path");
        base.classList.add("wireBase");
        flow.classList.add("wireFlow");
        svg.append(base, flow);
        paths.push({base, flow, d: "", live: false});
      }
      const slot = paths[i];
      if (slot.d !== curve.d) {
        slot.base.setAttribute("d", curve.d);
        slot.flow.setAttribute("d", curve.d);
        slot.d = curve.d;
      }
      if (slot.live !== curve.live) {
        slot.flow.classList.toggle("live", curve.live);
        slot.live = curve.live;
      }
    }
  };
}
