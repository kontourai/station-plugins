import { main } from './server.js';

main().catch((error) => {
  process.stderr.write(
    `ci-guardian MCP server failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
