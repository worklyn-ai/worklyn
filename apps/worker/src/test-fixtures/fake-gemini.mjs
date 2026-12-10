#!/usr/bin/env node
// Test stand-in for `gemini --output-format stream-json` (D96): the real event shapes.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const now = () => new Date().toISOString();
const out = (obj) => process.stdout.write(`${JSON.stringify({ ...obj, timestamp: now() })}\n`);
const flag = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : null;
};

if (args.includes('--version')) {
  console.log('0.40.0');
  process.exit(0);
}
if (args.includes('--help')) {
  console.log(
    '  -o, --output-format  The format of the CLI output. [choices: "text", "json", "stream-json"]',
  );
  process.exit(0);
}
if (flag('--output-format') !== 'stream-json' || !args.includes('-p')) {
  console.error(`unexpected arguments: ${args.join(' ')}`);
  process.exit(42);
}

let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;

const approval = flag('--approval-mode');
const model = flag('--model');
const settingsPath = process.env.GEMINI_CLI_SYSTEM_SETTINGS_PATH;
const settings =
  settingsPath && existsSync(settingsPath) ? JSON.parse(readFileSync(settingsPath, 'utf8')) : {};
const pause = Number(process.env.FAKE_STREAM_MS ?? 30);
const sleep = () => new Promise((r) => setTimeout(r, pause));

out({
  type: 'init',
  session_id: 'gem-1',
  model: model === 'flash' ? 'gemini-3.8-flash' : 'gemini-3.1-pro-preview',
});
out({ type: 'message', role: 'user', content: prompt });
for (const word of ['Let ', 'me ', 'look.']) {
  out({ type: 'message', role: 'assistant', content: word, delta: true });
  await sleep();
}
out({
  type: 'tool_use',
  tool_name: 'read_file',
  tool_id: 'read-1',
  parameters: { absolute_path: join(process.cwd(), 'README.md') },
});
out({ type: 'tool_result', tool_id: 'read-1', status: 'success', output: '# Demo' });

if (process.env.FAKE_FAIL_REASON) {
  out({ type: 'error', severity: 'error', message: process.env.FAKE_FAIL_REASON });
  out({
    type: 'result',
    status: 'error',
    error: { type: 'Error', message: process.env.FAKE_FAIL_REASON },
  });
  process.exit(1);
}

// Only yolo work runs change files; answers have no changing tools at all.
if (approval === 'yolo') {
  writeFileSync(join(process.cwd(), 'gemini.txt'), 'made by gemini\n');
  out({
    type: 'tool_use',
    tool_name: 'write_file',
    tool_id: 'write-1',
    parameters: { file_path: join(process.cwd(), 'gemini.txt'), content: 'made by gemini\n' },
  });
  out({ type: 'tool_result', tool_id: 'write-1', status: 'success', output: 'ok' });
}

const text =
  process.env.FAKE_RESULT_TEXT ??
  `Gemini: approval=${approval} model=${model ?? 'default'} trusted=${process.env.GEMINI_CLI_TRUST_WORKSPACE ?? 'no'} hooks=${settings.hooksConfig?.enabled === false ? 'off' : 'on'} excluded=${(settings.tools?.exclude ?? []).includes('run_shell_command') ? 'shell' : 'none'} mcp=${Object.keys(settings.mcpServers ?? {}).join(',') || 'none'} workerToken=${process.env.WORKLYN_WORKER_TOKEN ? 'LEAKED' : 'absent'}`;
for (const word of text.match(/\S+\s*/g)) {
  out({ type: 'message', role: 'assistant', content: word, delta: true });
  await sleep();
}
out({
  type: 'result',
  status: 'success',
  stats: {
    total_tokens: 1500,
    input_tokens: 1400,
    output_tokens: 100,
    cached: 0,
    input: 1400,
    duration_ms: 900,
    tool_calls: 1,
  },
});
