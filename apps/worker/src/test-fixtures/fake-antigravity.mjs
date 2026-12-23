#!/usr/bin/env node
// Test stand-in for Antigravity CLI (D196): stream-json in and out, with the shapes of
// antigravity.google/docs/cli/headless (v1.6).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const flag = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : null;
};

if (args.includes('--version')) {
  console.log(process.env.FAKE_ANTIGRAVITY_VERSION ?? '1.6.2');
  process.exit(0);
}
if (args[0] === 'models') {
  console.log('gemini-4-neon-high     Gemini Neon (High)\ngemini-3.8-flash-medium  Gemini Flash');
  console.log('Some notice for people');
  process.exit(0);
}
if (flag('--input-format') !== 'stream-json' || flag('--output-format') !== 'stream-json') {
  console.error(`unexpected arguments: ${args.join(' ')}`);
  process.exit(1);
}

let stdin = '';
for await (const chunk of process.stdin) stdin += chunk;
const message = JSON.parse(stdin.trim());
const prompt = message.event === 'user' ? message.message.content : '';

const id = 'conv_1';
const out = (event, data) =>
  process.stdout.write(`${JSON.stringify({ event, conversation_id: id, [event]: data })}\n`);
const step = (data) => out('step_update', { conversation_id: id, ...data });
const usage = { input_tokens: 900, output_tokens: 60, thinking_tokens: 20, total_tokens: 980 };
const result = (data) => out('result', { conversation_id: id, num_turns: 1, usage, ...data });

if (process.env.FAKE_FAIL_REASON) {
  result({ status: 'ERROR', response: '', error: process.env.FAKE_FAIL_REASON });
  process.exit(1);
}

const settings = JSON.parse(readFileSync(flag('--settings'), 'utf8'));
const { allow, deny } = settings.permissions;
out('init', { cwd: process.cwd(), tools: ['run_command'], permission_mode: 'request-review' });
step({ step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Let me ' });
step({ step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: 'look.' });

const write = { step_index: 2, step_type: 'tool', tool_name: 'write_file' };
const info = { name: 'write_file', parameters: { Path: join(process.cwd(), 'antigravity.txt') } };
step({ ...write, state: 'ACTIVE', tool_info: info });
// The real one refuses by its rules, deny first: so does this one.
const mayWrite = settings.agentMode === 'accept-edits' && !deny.includes('write_file(*)');
if (mayWrite) writeFileSync('antigravity.txt', 'made by antigravity\n');
step({
  ...write,
  state: 'DONE',
  tool_info: {
    ...info,
    ...(mayWrite ? { output: 'ok' } : { error: { type: 'permission', message: 'Denied' } }),
  },
});

const folders = [process.cwd(), flag('--add-dir')].filter(Boolean);
const mcp = folders
  .map((f) => join(f, '.agents', 'mcp_config.json'))
  .filter((f) => existsSync(f))
  .flatMap((f) => Object.keys(JSON.parse(readFileSync(f, 'utf8')).mcpServers));
const answer =
  process.env.FAKE_RESULT_TEXT ??
  `Antigravity: model=${flag('--model') ?? 'default'} commands=${allow.includes('command(*)') && !deny.includes('command(*)')} inProject=${existsSync('README.md')} mcp=${mcp.join(',') || 'none'} prompt=${prompt ? 'yes' : 'no'} workerToken=${process.env.WORKLYN_WORKER_TOKEN ? 'LEAKED' : 'absent'}`;
step({ step_index: 3, state: 'ACTIVE', step_type: 'agent_response', text_delta: answer });
step({ step_index: 3, state: 'DONE', step_type: 'agent_response' });
result({ status: 'SUCCESS', response: answer });
