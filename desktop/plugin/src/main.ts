// Entry point of the plugin's MCP server. Any fatal error lands on stderr with a non-zero exit —
// never on stdout, which carries the protocol. The server itself lives in server.ts so tests can
// import it without anything starting.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { pluginVersion, startServer } from './server';

async function main(): Promise<void> {
  const server = await startServer();
  await server.connect(new StdioServerTransport());
  process.stderr.write(`[telacanvas] plugin server ${pluginVersion()} ready (mcp)\n`);
}

main().catch((error) => {
  process.stderr.write(`[telacanvas] fatal: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exitCode = 1;
});
