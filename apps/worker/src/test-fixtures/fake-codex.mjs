#!/usr/bin/env node
// Test stand-in for `codex exec --json` (D96): the real JSONL event shapes, no network.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const out = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
const flag = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : null;
};

if (args.includes('--version')) {
  console.log('codex-cli 0.99.0');
  process.exit(0);
}
if (args[0] === 'exec' && args.includes('--help')) {
  console.log(
    'Usage: codex exec [OPTIONS] [PROMPT]\n      --json   Print events to stdout as JSONL',
  );
  process.exit(0);
}
if (args[0] === 'debug' && args[1] === 'models') {
  const m = (slug, display_name, visibility) => ({ slug, display_name, visibility });
  const models = [m('gpt-9-astra', 'GPT-9-Astra', 'list'), m('gpt-reserve', 'GPT-Reserve', 'hide')];
  console.log(JSON.stringify({ models: [...models, m('o9-mini', 'O9 Mini', 'list')] }));
  process.exit(0);
}
// Its app server: the plan's limits (D199), after its own greeting.
if (args[0] === 'app-server') {
  let sent = '';
  for await (const chunk of process.stdin) {
    sent += chunk;
    if (!sent.includes('account/rateLimits/read')) continue;
    out({ id: 1, result: { userAgent: 'fake' } });
    out({ method: 'log', params: {} });
    if (process.env.FAKE_CODEX_LIMITS_ERROR) {
      out({ id: 2, error: { code: -32600, message: process.env.FAKE_CODEX_LIMITS_ERROR } });
      continue;
    }
    const window = (usedPercent, windowDurationMins) => ({
      usedPercent,
      windowDurationMins,
      resetsAt: 4070931600,
    });
    const codex = { limitName: null, primary: window(2, 300), secondary: window(0, 10080) };
    const mini = { limitName: 'Mini', primary: window(130, 1440), secondary: null };
    out({ id: 2, result: { rateLimits: codex, rateLimitsByLimitId: { codex, mini } } });
  }
  process.exit(0);
}
if (args[0] !== 'exec' || !args.includes('--json') || args.at(-1) !== '-') {
  console.error(`unexpected arguments: ${args.join(' ')}`);
  process.exit(2);
}

let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;

const sandbox = flag('--sandbox');
const model = flag('--model');
const overrides = args.flatMap((a, i) => (args[i - 1] === '-c' ? [a] : []));

out({ type: 'thread.started', thread_id: 'thread-1' });
out({ type: 'turn.started' });
out({ type: 'item.completed', item: { id: 'item_0', type: 'reasoning', text: '**Planning**' } });
out({
  type: 'item.started',
  item: {
    id: 'item_1',
    type: 'command_execution',
    command: "bash -lc 'ls -la'",
    status: 'in_progress',
  },
});
out({
  type: 'item.completed',
  item: {
    id: 'item_1',
    type: 'command_execution',
    command: "bash -lc 'ls -la'",
    aggregated_output: 'README.md\n',
    exit_code: 0,
    status: 'completed',
  },
});

if (process.env.FAKE_FAIL_REASON) {
  out({ type: 'turn.failed', error: { message: process.env.FAKE_FAIL_REASON } });
  process.exit(1);
}

// Work runs may write in the workspace; answers can't (Codex's read-only sandbox).
if (sandbox === 'workspace-write') {
  writeFileSync(join(process.cwd(), 'codex.txt'), 'made by codex\n');
  out({
    type: 'item.completed',
    item: {
      id: 'item_2',
      type: 'file_change',
      changes: [{ path: join(process.cwd(), 'codex.txt'), kind: 'add' }],
      status: 'completed',
    },
  });
}

const text =
  process.env.FAKE_RESULT_TEXT ??
  `Codex: sandbox=${sandbox} model=${model ?? 'default'} overrides=${overrides.join('|') || 'none'} mcpToken=${process.env.MCP_BEARER_FLOW ? 'env' : 'none'} worktreeToken=${process.env.WORKLYN_WORKER_TOKEN ? 'LEAKED' : 'absent'} prompt=${prompt.includes('# Your task') ? 'yes' : 'no'}`;
out({ type: 'item.completed', item: { id: 'item_3', type: 'agent_message', text } });
out({
  type: 'turn.completed',
  usage: {
    input_tokens: 1200,
    cached_input_tokens: 800,
    output_tokens: 90,
    reasoning_output_tokens: 10,
  },
});
