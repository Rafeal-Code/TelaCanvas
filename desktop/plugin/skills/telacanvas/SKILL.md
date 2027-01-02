---
name: telacanvas
description: Open and drive TelaCanvas, a local node canvas for AI images and videos backed by Tela Studio. Use when the user wants to open the canvas (in an embedded panel, in a side tab, or standalone in a browser), inspect or edit nodes, wire inputs, preflight workflows, or generate images/videos.
---

# TelaCanvas

TelaCanvas runs as a local loopback service (default `http://127.0.0.1:17880`, token in the URL `#k=` fragment). It can run completely without an AI harness (standalone in a browser) and also attach to any harness through its stdio MCP server (`dist/server.mjs`).

## Opening the canvas

- Call `open_canvas` when the user says 打开画布 / open the canvas.
  - It starts the host only if none is running for the data folder (and never stops an existing one). Starting Tela Studio depends on the user's 「自动启动引擎」 setting in the canvas UI; opening the canvas itself does not consume GPU.
  - The tool declares the MCP Apps resource `ui://telacanvas/panel.html`.
  - Harnesses with MCP Apps support render it inline or in their panel; harnesses with a right side-tab (such as ZCode) show the 「TelaCanvas 画布」 tab; other harnesses use the returned `http://127.0.0.1:.../#k=...` URL.
- Pass `openInBrowser: true` to `open_canvas` when the user wants the system browser, or when the harness cannot display embedded panels.

## Operating the canvas with `canvas_*` tools

1. Read before writing: `canvas_list_nodes` then `canvas_get_node` (nodes can be referenced by id or case-insensitive title; prefer id when titles repeat).
2. Edit and wire: `canvas_update_node` (prompt, negative, title, seconds, aspect, count, seed, mode, sampling `recipe`), `canvas_connect` / `canvas_disconnect`. Pass `slot` explicitly when the user names a port (`prompt`, `first`, `last`, `ref:N`, `clip`, etc.); otherwise a compatible free port is chosen.
3. Switch projects only when asked: `canvas_list_projects` / `canvas_open_project`. Never force-open a project just to read it.
4. Never spend GPU without explicit permission:
   - Only edit or run `canvas_preflight` when the user asks to edit, optimize prompts, or check setup.
   - Call `canvas_generate` only when the user explicitly asks to generate / run. Use `canvas_run_status` to poll tasks submitted with `wait: false`.

## Standalone use (no harness)

The release folder includes `standalone.mjs` plus double-click launchers (`start-canvas.bat` on Windows, `start-canvas.sh` / `start-canvas.command` on macOS/Linux). Running `node standalone.mjs` starts (or reuses) the same canvas service and opens it in the default browser. `node standalone.mjs --stop` stops it safely, refusing while generation tasks are active.
