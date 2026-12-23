#!/usr/bin/env node
// Test stand-in for GitHub Copilot CLI (D196): `copilot --output-format=json`, with the event
// shapes of github/copilot-sdk's generated/session-events.ts and the closing "result" line.
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1) ?? null;
const list = (name) => (flag(name) ?? '').split(',').filter(Boolean);

if (args.includes('--version')) {
  console.log('GitHub Copilot CLI 1.0.129.');
  process.exit(0);
}
if (args.includes('--help')) {
  console.log(process.env.FAKE_COPILOT_OLD ? 'Usage: copilot' : 'Usage: copilot --output-format');
  process.exit(0);
}
// The connection its SDK uses: framed JSON-RPC, one request at a time (D197).
if (args.includes('--headless') && args.includes('--stdio')) {
  const reply = (message) => {
    const body = JSON.stringify({ jsonrpc: '2.0', ...message });
    process.stdout.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  };
  for await (const chunk of process.stdin) {
    const { id, method } = JSON.parse(String(chunk).split('\r\n\r\n')[1]);
    if (method === 'connect') {
      reply({ id: 'x', method: 'log', params: {} });
      reply({ id, result: { ok: true, protocolVersion: 3 } });
    } else if (method === 'account.getQuota') {
      const quota = (isUnlimitedEntitlement, entitlementRequests, usedRequests) => ({
        isUnlimitedEntitlement,
        entitlementRequests,
        usedRequests,
        remainingPercentage: 0.75,
        resetDate: '2099-01-01T00:00:00Z',
      });
      const quotaSnapshots = {
        chat: quota(true, -1, 9),
        premium_interactions: quota(false, 300, 75),
      };
      reply({ id, result: { meters: [], quotaSnapshots } });
    } else {
      const models = [
        { id: 'claude-opus-9', name: 'Claude Opus 9 – new' },
        { id: 'gpt-9', name: 'GPT-9', policy: { state: 'disabled' } },
      ];
      reply({ id, result: { models } });
    }
  }
  process.exit(0);
}
if (flag('--output-format') !== 'json' || !args.includes('--no-ask-user')) {
  console.error(`unexpected arguments: ${args.join(' ')}`);
  process.exit(1);
}

let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;

let n = 0;
const out = (type, data) =>
  process.stdout.write(
    `${JSON.stringify({ type, data, id: `e${++n}`, timestamp: new Date().toISOString(), parentId: null })}\n`,
  );
const end = (exitCode) => {
  process.stdout.write(
    `${JSON.stringify({ type: 'result', sessionId: 's1', exitCode, usage: { premiumRequests: 1 } })}\n`,
  );
  process.exitCode = exitCode;
};

if (process.env.FAKE_FAIL_REASON) {
  out('session.error', { errorType: 'quota', message: process.env.FAKE_FAIL_REASON });
  end(1);
} else {
  out('session.start', { sessionId: 's1', selectedModel: flag('--model') ?? 'claude-sonnet-5.5' });
  out('assistant.message', { messageId: 'm1', content: 'Let me look.', outputTokens: 10 });
  out('tool.execution_start', {
    toolCallId: 't1',
    toolName: 'create',
    arguments: { path: 'copilot.txt', file_text: 'made by copilot\n' },
  });
  // The real one refuses what isn't allowed, and what is denied first: so does this one.
  const may = list('--allow-tool').includes('write') && !list('--deny-tool').includes('write');
  if (may) writeFileSync('copilot.txt', 'made by copilot\n');
  out('tool.execution_complete', {
    toolCallId: 't1',
    success: may,
    ...(may ? { result: { content: 'Created' } } : { error: { message: 'Permission denied' } }),
  });
  const mcpFile = flag('--additional-mcp-config')?.slice(1);
  const mcp = mcpFile ? Object.keys(JSON.parse(readFileSync(mcpFile, 'utf8')).mcpServers) : [];
  const answer =
    process.env.FAKE_RESULT_TEXT ??
    `Copilot: model=${flag('--model') ?? 'default'} allow=${flag('--allow-tool')} deny=${flag('--deny-tool') ?? 'none'} mcp=${mcp.join(',') || 'none'} allowAll=${process.env.COPILOT_ALLOW_ALL} github=${process.env.GITHUB_TOKEN ? 'LEAKED' : 'absent'} prompt=${prompt ? 'yes' : 'no'} workerToken=${process.env.WORKLYN_WORKER_TOKEN ? 'LEAKED' : 'absent'}`;
  out('assistant.message_delta', { messageId: 'm2', deltaContent: answer.slice(0, 8) });
  out('assistant.message_delta', { messageId: 'm2', deltaContent: answer.slice(8) });
  out('assistant.message', { messageId: 'm2', content: answer, outputTokens: 40 });
  end(0);
}
