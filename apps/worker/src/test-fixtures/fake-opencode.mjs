#!/usr/bin/env node
// Test stand-in for OpenCode 2 (D195): `opencode run --format json`, with the event shapes of
// its packages/cli/src/run/noninteractive.ts at v2.6.7.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const flag = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : null;
};

if (args.includes('--version')) {
  console.log(process.env.FAKE_OPENCODE_VERSION ?? '2.6.7');
  process.exit(0);
}
if (args[0] === 'models') {
  // Without --standalone the real one leaves a background server running.
  if (!args.includes('--standalone')) process.exit(2);
  console.log('huggingface/zai-org/GLM-5.3\nollama/qwen3:8b\nnot a model');
  process.exit(0);
}
if (args[0] !== 'run' || flag('--format') !== 'json' || !args.includes('--standalone')) {
  console.error(`unexpected arguments: ${args.join(' ')}`);
  process.exit(1);
}

let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;

const config = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT ?? '{}');
const sessionID = 'ses_1';
const out = (type, data) =>
  process.stdout.write(`${JSON.stringify({ type, timestamp: Date.now(), sessionID, ...data })}\n`);
const part = (type, messageID, data) => ({
  id: `prt_${type}`,
  sessionID,
  messageID,
  type,
  ...data,
});
const tool = (id, name, input, state) =>
  out('tool_use', {
    part: {
      partID: `prt_${id}`,
      sessionID,
      messageID: 'msg_1',
      type: 'tool',
      id,
      tool: name,
      state: { input, ...state },
    },
  });
const usage = { input: 700, output: 40, reasoning: 10, cache: { read: 100, write: 0 } };

if (process.env.FAKE_FAIL_REASON) {
  out('error', { error: { type: 'unknown', message: process.env.FAKE_FAIL_REASON } });
  process.exit(1);
}

out('step_start', { part: part('step-start', 'msg_1', {}) });
out('text', { part: part('text', 'msg_1', { text: 'Let me look.' }) });
tool('call_1', 'read', { path: 'README.md' }, { status: 'completed', output: '# Demo' });

// The real one refuses edits by the rules it is given: so does this one.
const policies = (config.policies ?? []).filter((p) => p.action === 'tool.use');
const mayEdit = !policies.some((p) => p.resource === '*' && p.effect === 'deny');
if (mayEdit) {
  writeFileSync(join(process.cwd(), 'opencode.txt'), 'made by opencode\n');
  tool(
    'call_2',
    'write',
    { path: 'opencode.txt', content: 'made by opencode\n' },
    { status: 'completed', output: 'ok' },
  );
} else {
  tool(
    'call_2',
    'write',
    { path: 'opencode.txt', content: 'x' },
    { status: 'error', error: 'Blocked by configuration policy' },
  );
}
out('step_finish', {
  part: part('step-finish', 'msg_1', { reason: 'tool-calls', cost: 0.01, tokens: usage }),
});
out('step_start', { part: part('step-start', 'msg_2', {}) });
out('text', {
  part: part('text', 'msg_2', {
    text:
      process.env.FAKE_RESULT_TEXT ??
      `OpenCode: agent=${flag('--agent')} model=${flag('--model') ?? 'default'} auto=${args.includes('--auto')} project=${process.env.OPENCODE_CONFIG_PROJECT_DISABLE === '1' ? 'off' : 'on'} mcp=${Object.keys(config.mcp?.servers ?? {}).join(',') || 'none'} prompt=${prompt ? 'yes' : 'no'} workerToken=${process.env.WORKLYN_WORKER_TOKEN ? 'LEAKED' : 'absent'}`,
  }),
});
out('step_finish', {
  part: part('step-finish', 'msg_2', { reason: 'stop', cost: 0.02, tokens: usage }),
});
