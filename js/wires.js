export function wirePath(left, top, x, y, bend = Math.max(55, Math.abs(x - left) * 0.5)) {
  return `M${left} ${top} C${left + bend} ${top} ${x - bend} ${y} ${x} ${y}`;
}

// Preserve path elements and their animation during a drag. Update geometry
// by position in the ordered edge list. The temporary wire always comes last.
export function createWireRenderer(svg) {
  const paths = [];
  return function render(nodes, element, busy, pending) {
    const sources = new Map(nodes.map(node => [node.id, node]));
    const curves = [];
    function curve(source, x, y, live = false) {
      const card = element(source);
      curves.push({
        d: wirePath(source.x + card.offsetWidth, source.y + card.offsetHeight / 2, x, y),
        live: Boolean(live),
      });
    }
    for (const target of nodes) {
      if (!target.links.length) continue;
      const card = element(target);
      if (!card) continue;
      const y = target.y + card.offsetHeight / 2;
      for (const id of target.links) {
        const source = sources.get(id);
        if (source && element(source)) curve(source, target.x, y, busy(target) || busy(source));
      }
    }
    if (pending && pending.x != null && element(pending.n)) {
      const {n,x,y} = pending;
      if (pending.reverse) {
        curves.push({ d: wirePath(x, y, n.x, n.y + element(n).offsetHeight / 2, 70), live: false });
      } else {
        curve(n, x, y);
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
