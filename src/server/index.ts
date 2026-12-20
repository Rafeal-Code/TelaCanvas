// StoryDesk server entry: MCP mode (default) and/or --web[=port] mode.
// Any fatal error lands on stderr with a non-zero exit — never on stdout.
import { StoryDeskApp } from './api';
import { VERSION } from './env';
import { log, startMcp } from './mcp';
import { startWeb } from './web';

interface CliOptions {
  web: boolean;
  webPort: number;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = { web: false, webPort: 17899 };
  for (const arg of argv.slice(2)) {
    if (arg === '--web') {
      options.web = true;
      options.webPort = 17899;
    } else if (arg.startsWith('--web=')) {
      options.web = true;
      const port = Number(arg.slice('--web='.length));
      options.webPort = Number.isFinite(port) && port >= 0 ? Math.floor(port) : 17899;
    }
  }
  return options;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv);
  const app = new StoryDeskApp();
  log(`storydesk ${VERSION} starting (data=${app.paths.dataDir}, workspace=${app.paths.workspace})`);

  if (options.web) {
    // web-only mode: no stdio, serve the panel on the requested port
    const web = await startWeb(app, options.webPort);
    app.setWebUrl(web.url);
    log(`panel ready at ${web.url}`);
    log(`press Ctrl+C to stop`);
  } else {
    // MCP mode over stdio; an ephemeral web side-server is a bonus for the panel's file flows.
    try {
      const web = await startWeb(app, 0);
      app.setWebUrl(web.url);
      log(`web side-server at ${web.url}`);
    } catch (error) {
      log(`web side-server unavailable: ${error instanceof Error ? error.message : error}`);
    }
    await startMcp(app);
  }
}

main().catch((error) => {
  process.stderr.write(`[storydesk] fatal: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exitCode = 1;
});
