import { HkmaClient } from '@hkma-mcp/hkma-client';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { SERVER_INSTRUCTIONS, SERVER_NAME, SERVER_VERSION } from './meta.js';
import { registerFindBankLocation } from './tools/find-bank-location.js';
import { registerGetInterestRates } from './tools/get-interest-rates.js';
import { registerServerInfo } from './tools/server-info.js';

export function createServer(): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: SERVER_INSTRUCTIONS },
  );

  const client = new HkmaClient();

  registerServerInfo(server);
  registerFindBankLocation(server, client);
  registerGetInterestRates(server, client);

  return server;
}

export async function run(): Promise<void> {
  const server = createServer();
  // stdout is the MCP transport — anything written there that is not a protocol
  // message corrupts the stream, so diagnostics must go to stderr.
  await server.connect(new StdioServerTransport());
  process.stderr.write(`${SERVER_NAME} ${SERVER_VERSION} ready on stdio\n`);
}
