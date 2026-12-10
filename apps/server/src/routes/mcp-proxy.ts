import type { FastifyReply, FastifyRequest } from 'fastify';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { WORKLYN_VERSION } from '@worklyn/shared';
import type { SecretBox } from '../services/secrets.js';

/**
 * A run's token for the MCP endpoints Worklyn serves to agents: its execution id, signed for
 * one purpose. It only works while that run is active (the endpoints check).
 */
export const runToken = (secrets: SecretBox, purpose: string, executionId: string) =>
  `${executionId}.${secrets.sign(`${purpose}:${executionId}`)}`;

/** The execution id behind a run token, if the signature is right. */
export function verifyRunToken(
  secrets: SecretBox,
  purpose: string,
  header: string | undefined,
): string | null {
  const token = header?.startsWith('Bearer ') ? header.slice(7) : '';
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const executionId = token.slice(0, dot);
  return secrets.verify(`${purpose}:${executionId}`, token.slice(dot + 1)) ? executionId : null;
}

export const resultText = (result: CallToolResult) =>
  (result.content ?? []).map((c) => (c.type === 'text' ? c.text : '')).join('\n');

/**
 * Answer one agent request as an MCP server offering `tools`, passing calls to `call`.
 * Stateless: each HTTP request stands alone, like the agent's other calls. A tool the run
 * may not use gets `denied(name)` as an error result, so the agent can tell people why.
 */
export async function serveMcp(
  request: FastifyRequest,
  reply: FastifyReply,
  opts: {
    name: string;
    instructions: string;
    tools: Tool[];
    call: (name: string, args: Record<string, unknown>) => Promise<CallToolResult>;
    denied: (name: string) => string;
  },
) {
  const server = new Server(
    { name: opts.name, version: WORKLYN_VERSION },
    { capabilities: { tools: {} }, instructions: opts.instructions },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: opts.tools }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const { name, arguments: args = {} } = req.params;
    if (!opts.tools.some((t) => t.name === name)) {
      return { isError: true, content: [{ type: 'text' as const, text: opts.denied(name) }] };
    }
    return opts.call(name, args);
  });

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  reply.hijack();
  reply.raw.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(request.raw, reply.raw, request.body);
}
