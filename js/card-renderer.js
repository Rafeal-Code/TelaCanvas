// Project each node into markup once per draw. Its upstream inputs can change
// without changing the node itself, so comparing node identity alone is unsafe.
export function createCardRenderer(container, observer) {
  let previous = new Map();
  return function render(nodes, htmlFor) {
    // 正在编辑的卡片输入框：整卡被替换后按 data-input + 属主/字段定位找回，
    // 连同焦点、光标与滚动位置一起还原，避免重绘打断正文、表格或剧本输入。
    const editor = document.activeElement;
    const snapshot =
      (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) &&
      editor.dataset.input
        ? {
            element: editor,
            input: editor.dataset.input,
            prop: editor.dataset.prop,
            node: editor.dataset.node || "",
            idx: editor.dataset.idx,
            kind: editor.dataset.kind,
            scene: editor.dataset.scene,
            block: editor.dataset.block,
            type: editor.type,
            value: editor.value,
            selectionStart: editor.selectionStart,
            selectionEnd: editor.selectionEnd,
            selectionDirection: editor.selectionDirection,
            scrollTop: editor.scrollTop,
            scrollLeft: editor.scrollLeft,
            wasExpanded: Boolean(editor.closest("details")?.open),
            inDetails: Boolean(editor.closest("details")),
            tableClass: editor.closest("table")?.className || "",
          }
        : null;
    let restoreEditor;
    const next = new Map();
    const changed = [];
    const scrolls = [];
    for (const node of nodes) {
      const html = htmlFor(node);
      const old = previous.get(node);
      if (old && old.html === html && old.element.parentNode === container) {
        next.set(node, old);
      } else {
        // A resized work node scrolls its body; keep that position across the
        // whole-card replacement that an edited note or status causes.
        const body = old?.element?.querySelector(".workBody");
        if (body) scrolls.push([node, body.scrollTop, body.scrollLeft]);
        changed.push(node);
        next.set(node, { html, element: null });
      }
    }

    if (changed.length === nodes.length) {
      observer.disconnect();
      container.innerHTML = changed.map(node => next.get(node).html).join("");
      let card = container.firstElementChild;
      for (const node of nodes) {
        next.get(node).element = card;
        observer.observe(card);
        card = card.nextElementSibling;
      }
    } else {
      for (const [node, record] of previous) {
        if (next.get(node) !== record) {
          observer.unobserve(record.element);
          record.element.remove();
        }
      }
      let cursor = container.firstElementChild;
      for (const node of nodes) {
        const record = next.get(node);
        if (!record.element) {
          if (cursor) cursor.insertAdjacentHTML("beforebegin", record.html);
          else container.insertAdjacentHTML("beforeend", record.html);
          record.element = cursor ? cursor.previousElementSibling : container.lastElementChild;
          observer.observe(record.element);
        } else if (record.element !== cursor) {
          container.insertBefore(record.element, cursor);
        }
        cursor = record.element.nextElementSibling;
      }
    }
    if (snapshot && !snapshot.element.isConnected) {
      restoreEditor = () => {
        let field = null;
        for (const el of container.querySelectorAll("[data-input]")) {
          if (!(el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement)) continue;
          if (el.dataset.input !== snapshot.input) continue;
          if (el.type !== snapshot.type) continue;
          if (snapshot.node && el.dataset.node !== snapshot.node) continue;
          if (Boolean(el.closest("details")) !== snapshot.inDetails) continue;
          if ((el.closest("table")?.className || "") !== snapshot.tableClass) continue;
          if (snapshot.input === "node-prop" && el.dataset.prop !== snapshot.prop) continue;
          if (
            snapshot.input === "shot-field" &&
            (el.dataset.prop !== snapshot.prop || el.dataset.idx !== snapshot.idx)
          ) continue;
          if (
            snapshot.input === "shot-ref" &&
            (el.dataset.kind !== snapshot.kind || el.dataset.idx !== snapshot.idx)
          ) continue;
          if (
            snapshot.input === "script-block" &&
            (el.dataset.prop !== snapshot.prop ||
              el.dataset.scene !== snapshot.scene ||
              el.dataset.block !== snapshot.block)
          ) continue;
          field = el;
          break;
        }
        if (!field || field.value !== snapshot.value) return;
        // 输入框可能嵌在两层 details 里（详情 → MD 原文），只打开最近一层
        // 仍会被外层裁掉，导致聚焦失败、编辑器丢焦点。
        if (snapshot.wasExpanded) {
          for (let panel = field.closest("details"); panel; panel = panel.parentElement?.closest("details") ?? null) {
            panel.open = true;
          }
        }
        if (!field.getClientRects().length) return;
        field.focus({ preventScroll: true });
        // Numeric inputs support focus but do not support selection ranges.
        if (typeof snapshot.selectionStart === "number" && snapshot.selectionStart !== null) {
          field.setSelectionRange(snapshot.selectionStart, snapshot.selectionEnd, snapshot.selectionDirection);
        }
        field.scrollTop = snapshot.scrollTop;
        field.scrollLeft = snapshot.scrollLeft;
      };
    }
    previous = next;
    // The caller re-applies node sizes after this render; restore then, once
    // an is-sized node is actually a scroll container again.
    const restoreScroll = () => {
      for (const [node, top, left] of scrolls) {
        const body = next.get(node)?.element?.querySelector(".workBody");
        if (!body) continue;
        body.scrollTop = top;
        body.scrollLeft = left;
      }
    };
    return { changed, restoreEditor, restoreScroll };
  };
}

// Lucide marks both placeholders and finished SVGs with data-lucide.
// Only replace placeholders. Reprocessing existing SVGs resets unrelated DOM.
export function createIconRenderer(lucide) {
  const icons = new Map();
  return function renderIcons() {
    if (!lucide) return;
    for (const item of document.querySelectorAll("i[data-lucide]")) {
      const name = item.getAttribute("data-lucide");
      if (!icons.has(name)) {
        const root = document.createElement("div");
        root.append(item.cloneNode(false));
        lucide.createIcons({ root });
        const svg = root.querySelector("svg");
        if (!svg) continue;
        icons.set(name, svg);
      }
      item.replaceWith(icons.get(name).cloneNode(true));
    }
  };
}
