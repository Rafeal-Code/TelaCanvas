// The panel is one small self-contained page: it fills the ZCode panel with the canvas, which the
// host serves on its own loopback port. ZCode lets the nested page in because the resource names
// that exact origin in its frameDomains (see server.ts). The canvas keeps its own origin, so its
// login key, storage and media all stay between the page and the host as before.

export const PANEL_URI = 'ui://telacanvas/panel.html';

/** `url` is always what hostUrl() wrote: http://127.0.0.1:<port>/#k=<key>, nothing else to escape in it. */
export function panelHtml(url: string): string {
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>TelaCanvas 画布</title>',
    '<style>',
    'html,body{margin:0;height:100%;background:#000;overflow:hidden}',
    'iframe{display:block;width:100%;height:100%;border:0;background:#000}',
    '</style>',
    '</head>',
    '<body>',
    `<iframe src="${url}" title="TelaCanvas 画布" allow="clipboard-write; fullscreen"></iframe>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
