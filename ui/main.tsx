import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { type ComponentProps, type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { GlassLayer } from "./components/liquid-glass/glass-layer";
import "./glass.css";

// Exclude the node graph and transient overlays so clear shell layers snapshot
// only the canvas surface (O(1) regardless of 10 or 200 nodes on board).
const SHELL_EXCEPT =
  "#world, header, .canvasTools, #canvasNotices, #hint, #emptyGuide, dialog, aside, #nodePicker, #choices, #toast";

// Disable per-frame cursor light chasing and surrounding mirror walks to eliminate
// idle pointermove redraws and expensive drawAround DOM walks.
const STATIC_OPTICS = { cursorLight: false, mirror: 0 } as const;

const FIELD_SELECTOR = "select[data-glass-field], input[data-glass-field]";

const roots = new WeakMap<Element, Root>();
const trackedDialogs = new WeakSet<Element>();
let enabled = false;
let gesturing = false;
let stateVersion = 0;
const stateListeners = new Set<() => void>();

let gestureObserver: MutationObserver | null = null;
let themeObserver: MutationObserver | null = null;

function subscribe(listener: () => void) {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

function getSnapshot() {
  return stateVersion;
}

function bumpState() {
  stateVersion++;
  for (const listener of stateListeners) listener();
}

function mount(host: Element, contents: ReactNode) {
  let root = roots.get(host);
  if (!root) {
    root = createRoot(host);
    roots.set(host, root);
  }
  flushSync(() => root.render(contents));
}

function unmount(host: Element) {
  roots.get(host)?.unmount();
  roots.delete(host);
}

function ensureIsland(host: Element, className: string, prepend = true): HTMLElement {
  let island = host.querySelector<HTMLElement>(`:scope > [data-glass-island].${className.split(" ")[0]}`);
  if (!island) {
    island = document.createElement("span");
    island.className = className;
    island.dataset.glassIsland = "";
    island.dataset.glassHost = "";
    island.setAttribute("aria-hidden", "true");
    if (prepend) host.prepend(island);
    else host.append(island);
  }
  return island;
}

function ShellLayer({
  slot = 0,
  optics,
  ...props
}: ComponentProps<typeof GlassLayer> & { slot?: number }) {
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const active = enabled && !gesturing;
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!active) {
      setReady(false);
      return;
    }
    let cancelled = false;
    let raf = 0;
    let remaining = Math.max(2, slot + 2);
    const tick = () => {
      if (cancelled) return;
      remaining--;
      if (remaining <= 0) setReady(true);
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [active, slot]);

  return (
    <GlassLayer
      {...props}
      live={false}
      disabled={!active || !ready}
      optics={optics ? { ...STATIC_OPTICS, ...optics } : STATIC_OPTICS}
    />
  );
}

function isGestureActive() {
  const view = document.getElementById("view");
  return Boolean(view?.classList.contains("navigating") || document.body.classList.contains("canvasGesture"));
}

function syncGestureState() {
  const next = isGestureActive();
  if (next === gesturing) return;
  gesturing = next;
  bumpState();
}

function refreshMountedIslands() {
  for (const host of document.querySelectorAll("[data-glass-island]")) {
    host.dispatchEvent(new Event("glass-measure"));
  }
}

function startObservers() {
  if (!gestureObserver) {
    gestureObserver = new MutationObserver(syncGestureState);
    const view = document.getElementById("view");
    if (view) gestureObserver.observe(view, { attributes: true, attributeFilter: ["class"] });
    gestureObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    syncGestureState();
  }
  if (!themeObserver) {
    themeObserver = new MutationObserver(refreshMountedIslands);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-palette", "data-theme", "data-custom-toolbar"],
    });
  }
}

function stopObservers() {
  gestureObserver?.disconnect();
  gestureObserver = null;
  themeObserver?.disconnect();
  themeObserver = null;
  gesturing = false;
}

function mountShell() {
  const header = document.querySelector("header");
  if (header) {
    const island = ensureIsland(header, "headerOptics");
    mount(island, <ShellLayer slot={0} tint={0.62} blur={7} except={SHELL_EXCEPT} swell={false} pull={false} />);
  }
  const nav = document.querySelector(".canvasTools > nav");
  if (nav) {
    const island = ensureIsland(nav, "shellOptics");
    mount(island, <ShellLayer slot={1} tint={0.76} blur={7} except={SHELL_EXCEPT} swell={false} pull={false} />);
    const primary = nav.querySelector(":scope > button.dark");
    if (primary) {
      const btnIsland = ensureIsland(primary, "buttonOptics");
      mount(btnIsland, <ShellLayer slot={2} material="tinted" swell={false} pull={false} />);
    }
  }
  const footer = document.querySelector(".canvasTools > footer");
  if (footer) {
    const island = ensureIsland(footer, "shellOptics");
    mount(island, <ShellLayer slot={3} tint={0.76} blur={7} except={SHELL_EXCEPT} swell={false} pull={false} />);
  }
}

function enhanceCloseButton(container: Element) {
  const close = container.querySelector(":scope > .title button");
  if (!close) return;
  close.classList.add("glassClose");
  const island = ensureIsland(close, "buttonOptics");
  mount(island, <ShellLayer slot={0} material="tinted" swell={false} pull={false} />);
}

export function disposeControls(container: Element) {
  for (const host of container.querySelectorAll("[data-glass-island]")) {
    unmount(host);
    host.remove();
  }
  for (const wrapper of container.querySelectorAll("[data-glass-wrapper]")) {
    const control = wrapper.querySelector<HTMLElement>(":scope > select, :scope > input");
    if (control) {
      const hadFocus = document.activeElement === control;
      wrapper.replaceWith(control);
      if (hadFocus) control.focus({ preventScroll: true });
    } else {
      wrapper.remove();
    }
  }
  for (const close of container.querySelectorAll(".glassClose")) {
    close.classList.remove("glassClose");
  }
}

export function enhanceToast(host: HTMLElement) {
  if (!enabled || host.hidden) return;
  const island = ensureIsland(host, "toastOptics");
  mount(island, <ShellLayer slot={0} material="tinted" swell={false} pull={false} />);
}

export function enhancePanel(panel: Element) {
  if (!enabled) return;
  enhanceCloseButton(panel);
}

function trackDialogClose(dialog: Element) {
  if (trackedDialogs.has(dialog)) return;
  trackedDialogs.add(dialog);
  dialog.addEventListener("close", () => disposeControls(dialog));
}

export function enhanceDialog(dialog: Element) {
  trackDialogClose(dialog);
  if (!enabled) return;
  enhanceCloseButton(dialog);
  enhanceFields(dialog);
}

export function enhancePreferences(dialog: Element) {
  trackDialogClose(dialog);
  if (!enabled) return;
  enhanceCloseButton(dialog);
  for (const tab of dialog.querySelectorAll(".prefTabs > button")) {
    const island = ensureIsland(tab, "tabOptics");
    mount(island, <ShellLayer slot={0} material="tinted" swell={false} pull={false} />);
  }
  enhanceFields(dialog);
}

export function enhanceFields(container: Element) {
  if (!enabled) return;
  for (const control of container.querySelectorAll<HTMLSelectElement | HTMLInputElement>(FIELD_SELECTOR)) {
    if (control.parentElement?.hasAttribute("data-glass-wrapper")) continue;
    const hadFocus = document.activeElement === control;
    const wrapper = document.createElement("div");
    wrapper.className = "glassField";
    wrapper.dataset.glassWrapper = "";
    control.replaceWith(wrapper);
    const optics = document.createElement("span");
    optics.className = "fieldOptics";
    optics.dataset.glassIsland = "";
    optics.dataset.glassHost = "";
    optics.setAttribute("aria-hidden", "true");
    wrapper.append(optics, control);
    if (hadFocus) control.focus({ preventScroll: true });
    mount(optics, <ShellLayer slot={0} material="tinted" swell={false} pull={false} />);
  }
}

export function isEnabled() {
  return enabled;
}

export function setEnabled(on: boolean) {
  const next = Boolean(on);
  if (next === enabled) return;
  enabled = next;
  if (!enabled) {
    stopObservers();
    disposeControls(document.body);
    bumpState();
    return;
  }
  startObservers();
  mountShell();
  const openPanel = document.querySelector("aside:not([hidden])");
  if (openPanel) enhancePanel(openPanel);
  for (const dialog of document.querySelectorAll("dialog[open]")) {
    if (dialog.id === "preferences") enhancePreferences(dialog);
    else enhanceDialog(dialog);
  }
  const toastEl = document.getElementById("toast");
  if (toastEl && !toastEl.hidden) enhanceToast(toastEl);
  bumpState();
}
