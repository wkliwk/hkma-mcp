import { HkmaClient } from '@hkma-mcp/hkma-client';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { describe, expect, it } from 'vitest';
import { SERVER_INSTRUCTIONS, SERVER_NAME, SERVER_VERSION } from '../src/meta.js';
import { registerFindBankLocation } from '../src/tools/find-bank-location.js';
import { registerGetInterestRates } from '../src/tools/get-interest-rates.js';
import { buildServerInfo, registerServerInfo } from '../src/tools/server-info.js';

async function connect() {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: SERVER_INSTRUCTIONS },
  );
  const client = new HkmaClient({
    fetchImpl: (() => {
      throw new Error('no network in tests');
    }) as unknown as typeof fetch,
    maxRetries: 0,
  });
  registerServerInfo(server);
  registerFindBankLocation(server, client);
  registerGetInterestRates(server, client);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: 'test', version: '0.0.0' });
  await Promise.all([server.connect(a), mcp.connect(b)]);
  return mcp;
}

describe('tools/list', () => {
  it('shows the input bounds in the JSON schema (#49)', async () => {
    const mcp = await connect();
    const { tools } = await mcp.listTools();
    const find = tools.find((t) => t.name === 'hk_find_bank_location');
    const props = (find?.inputSchema.properties ?? {}) as Record<string, Record<string, unknown>>;
    expect(props.limit?.maximum).toBe(100);
    expect(props.place?.maxLength).toBe(100);
    expect(props.districts?.maxItems).toBe(18);
    expect(props.radius_km?.maximum).toBe(100);
    const near = props.near?.properties as Record<string, Record<string, unknown>>;
    expect(near.lat).toMatchObject({ minimum: -90, maximum: 90 });
    expect(near.lon).toMatchObject({ minimum: -180, maximum: 180 });
    const rates = tools.find((t) => t.name === 'hk_get_interest_rates');
    expect(rates?.inputSchema.additionalProperties).toBe(false);
  });

  it('rejects an out-of-range call over the protocol without echoing input (#49)', async () => {
    const mcp = await connect();
    const result = await mcp.callTool({
      name: 'hk_find_bank_location',
      arguments: { place: 'SECRET'.repeat(5000) },
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).not.toContain('SECRET');
  });

  it('only references registered tools in instructions and descriptions (#51)', async () => {
    const mcp = await connect();
    const { tools } = await mcp.listTools();
    const registered = new Set(tools.map((t) => t.name));
    expect(registered).toEqual(
      new Set(['hk_server_info', 'hk_find_bank_location', 'hk_get_interest_rates']),
    );

    const texts = [mcp.getInstructions() ?? '', ...tools.map((t) => t.description ?? '')];
    for (const text of texts) {
      for (const name of text.match(/\bhk_[a-z_]+/g) ?? []) {
        expect(registered.has(name), `${name} is not a registered tool`).toBe(true);
      }
    }
  });

  it('does not promise features that do not exist (#51)', async () => {
    const mcp = await connect();
    const { tools } = await mcp.listTools();
    const text = [mcp.getInstructions() ?? '', ...tools.map((t) => t.description ?? '')].join('\n');
    expect(text).not.toMatch(/hk_get_bank_contact/);
    expect(text).not.toMatch(/files the user supplies|statement/i);
    // Negative statements are allowed; positive promises of these are not.
    expect(text).not.toMatch(/and which bank\s+hotline to call/i);
  });

  it('hk_server_info lists the three registered tools (#51)', () => {
    const caps = buildServerInfo().capabilities.join('\n');
    for (const name of ['hk_server_info', 'hk_find_bank_location', 'hk_get_interest_rates']) {
      expect(caps).toContain(name);
    }
  });
});
