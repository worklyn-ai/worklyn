import { guardedFetch } from './net-guard.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import { WORKLYN_VERSION } from '@worklyn/shared';

/** Calls tools on the Flow MCP server (D18a, D24). */
export interface FlowClient {
  call(tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** The Flow tools, as MCP tool definitions (for agents, D75). */
  listTools?(): Promise<Tool[]>;
  /** A tool call with the raw MCP result, passed through to agents (D75). */
  callRaw?(tool: string, args: Record<string, unknown>): Promise<CallToolResult>;
  close(): Promise<void>;
}

export type FlowClientFactory = (url: string, token: string) => Promise<FlowClient>;

/** MCP tool results carry JSON as text (or structuredContent); normalize to an object. */
function parseResult(result: unknown): Record<string, unknown> {
  const r = result as {
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
    content?: { type: string; text?: string }[];
  };
  const text = (r.content ?? [])
    .filter((c) => c.type === 'text' && c.text)
    .map((c) => c.text)
    .join('\n');
  if (r.isError) throw new Error(text.slice(0, 500) || 'Flow tool returned an error');
  if (r.structuredContent) return r.structuredContent;
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : { value: parsed };
  } catch {
    return { text };
  }
}

export const connectFlow: FlowClientFactory = async (url, token) => {
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    // Refuses metadata and link-local addresses, also after redirects.
    fetch: guardedFetch,
    // No sign-in (some public MCP servers): no Authorization header at all.
    requestInit: { headers: token ? { Authorization: `Bearer ${token}` } : {} },
  });
  const client = new Client({ name: 'worklyn', version: WORKLYN_VERSION });
  await client.connect(transport);
  return {
    async call(tool, args) {
      return parseResult(await client.callTool({ name: tool, arguments: args }));
    },
    async listTools() {
      const tools: Tool[] = [];
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? { cursor } : {});
        tools.push(...page.tools);
        cursor = page.nextCursor;
      } while (cursor);
      return tools;
    },
    async callRaw(tool, args) {
      return (await client.callTool({ name: tool, arguments: args })) as CallToolResult;
    },
    close: () => client.close(),
  };
};
