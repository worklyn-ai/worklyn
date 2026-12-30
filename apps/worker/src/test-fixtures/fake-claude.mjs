// Test double for `claude -p --output-format stream-json`.
// Modes via FAKE_CLAUDE_MODE: "ok" (default) writes hello.txt; "fail" errors; "slow" waits.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const mode = process.env.FAKE_CLAUDE_MODE ?? 'ok';
const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('9.9.9 (Claude Code)');
  process.exit(0);
}
if (args.includes('--help')) {
  console.log('  --include-partial-messages   Include partial message chunks as they arrive');
  process.exit(0);
}

// How much of the plan is used (D199): answered while its input is still open, like the real one.
if (args.includes('--input-format')) {
  let sent = '';
  for await (const chunk of process.stdin) {
    sent += chunk;
    if (!sent.includes('get_usage')) continue;
    const { request_id } = JSON.parse(sent.trim().split('\n').at(-1));
    const resets_at = '2099-01-01T06:20:00+00:00';
    const limits = [
      { kind: 'session', group: 'session', percent: 36, resets_at, scope: null },
      { kind: 'weekly_all', group: 'weekly', percent: 40, resets_at, scope: null },
      {
        kind: 'weekly_scoped',
        group: 'weekly',
        percent: 12,
        resets_at,
        scope: { model: { display_name: 'Opus' } },
      },
      // Which model, it doesn't say.
      { kind: 'weekly_scoped', group: 'weekly', percent: 99, resets_at, scope: {} },
    ];
    const usage = process.env.FAKE_NO_PLAN
      ? { rate_limits_available: false, rate_limits: null }
      : { rate_limits_available: true, rate_limits: { limits } };
    const response = { subtype: 'success', request_id, response: usage };
    console.log(JSON.stringify({ type: 'control_response', response: { request_id: 'hello' } }));
    console.log(JSON.stringify({ type: 'control_response', response }));
    sent = '';
  }
  if (!sent) process.exit(0);
  answerInitialize(sent);
}
// The SDK's "initialize": its models, before any prompt (D197).
function answerInitialize(sent) {
  const { request_id, request } = JSON.parse(sent);
  if (request.subtype !== 'initialize') process.exit(1);
  const models = [
    { value: 'default', displayName: 'Default (recommended)' },
    { value: 'opus', displayName: 'Opus 9.1' },
    { value: 'haiku', displayName: 'Haiku 9' },
  ];
  const response = { subtype: 'success', request_id, response: { models } };
  process.stdout.write(`${JSON.stringify({ type: 'control_response', response })}\n`);
  process.exit(0);
}
const prompt = readFileSync(0, 'utf8');
const settings = JSON.parse(readFileSync(args[args.indexOf('--settings') + 1], 'utf8'));
const out = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);

// Continuing a session (D137): a gone one fails before starting, like the real CLI; a known
// one answers with what it was sent, so tests can see only the new message went.
const resumeAt = args.indexOf('--resume');
if (resumeAt >= 0) {
  const id = args[resumeAt + 1];
  if (id === 'sess-gone') {
    process.stderr.write(`No conversation found with session ID: ${id}\n`);
    process.exit(1);
  }
  out({ type: 'system', subtype: 'init', session_id: id, model: 'fake-model' });
  // The project's tests failed (D262): FAKE_REPAIRS=1 repairs what they look for.
  if (prompt.includes("## The project's tests fail")) {
    if (process.env.FAKE_REPAIRS) writeFileSync(join(process.cwd(), 'repaired.txt'), 'yes\n');
    out({
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: process.env.FAKE_REPAIRS ? 'Added the missing file.' : 'Nothing I can do.',
      num_turns: 2,
      total_cost_usd: 0.001,
      usage: { input_tokens: 5, output_tokens: 5 },
    });
    process.exit(0);
  }
  out({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: `Continued ${id}. Sent: ${prompt.slice(0, 120)}${prompt.includes('## Attached files') ? ' [with attached files]' : ''}`,
    num_turns: 1,
    total_cost_usd: 0,
    usage: {},
  });
  process.exit(0);
}

out({ type: 'system', subtype: 'init', session_id: 'sess-1', model: 'fake-model' });

// A shadow clone's review (D185): answers with FAKE_CLONE_VERDICT, saying what it was given.
if (prompt.includes('## Whose clone you are') && prompt.includes("## The agent's question")) {
  // Answering a question (D186): FAKE_CLONE_ANSWER, sure when FAKE_CLONE_SURE is set.
  out({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: [
      `Learned: ${prompt.includes('asked for and decided before')}.`,
      '',
      '```worklyn-clone',
      JSON.stringify({
        answer: process.env.FAKE_CLONE_ANSWER ?? 'Small business owners',
        confident: process.env.FAKE_CLONE_SURE === '1',
        reason: 'They decided this for the project before.',
      }),
      '```',
    ].join('\n'),
    num_turns: 1,
    total_cost_usd: 0,
    usage: {},
  });
  process.exit(0);
}
if (prompt.includes('## Whose clone you are')) {
  const verdict = process.env.FAKE_CLONE_VERDICT ?? 'accept';
  out({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: [
      `Saw diff: ${prompt.includes('## The diff')}. Saw profile: ${prompt.includes('(their words)')}. Learned: ${prompt.includes('asked for and decided before')}.`,
      '',
      '```worklyn-clone',
      JSON.stringify({
        verdict,
        reason: verdict === 'accept' ? 'Meets the criteria.' : 'No test for the new file.',
        feedback: verdict === 'accept' ? '' : 'Add a test for hello.txt.',
      }),
      '```',
    ].join('\n'),
    num_turns: 1,
    total_cost_usd: 0,
    usage: {},
  });
  process.exit(0);
}

// A skill session (D176) that asks before writing anything: it ends with a question.
if (mode === 'skill-asks') {
  // Told to run the skill, or Worklyn's own kickoff (D177).
  const told =
    prompt.includes('## Run the skill /plan-project') || prompt.includes('## Guided kickoff');
  out({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: [
      `Told to run the skill: ${told}. Which users first?`,
      '',
      '```worklyn-proposal',
      JSON.stringify({
        kind: 'choices',
        question: 'Who uses it first?',
        options: [
          { label: 'Staff', description: 'Internal', recommended: true },
          { label: 'Customers', description: 'External' },
        ],
      }),
      '```',
    ].join('\n'),
    num_turns: 1,
    total_cost_usd: 0,
    usage: {},
  });
  process.exit(0);
}

// /commands in chat (D175): say what the run was given to run skills with.
if (mode === 'skills') {
  const allow = settings.permissions?.allow ?? [];
  const deny = settings.permissions?.deny ?? [];
  const sources = args[args.indexOf('--setting-sources') + 1];
  const facts = [
    `Skill tool: ${allow.includes('Skill')}`,
    `Write denied: ${deny.includes('Write') && deny.includes('Bash')}`,
    `Sources: ${sources || 'none'}`,
    `Plugins: ${Object.keys(settings.enabledPlugins ?? {}).join(',') || 'none'}`,
    `Runs skills: ${prompt.includes('run it with the Skill tool')}`,
  ];
  out({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: facts.join('. '),
    num_turns: 1,
    total_cost_usd: 0,
    usage: {},
  });
  process.exit(0);
}

// Reference projects (D163): read rules.md from the first --add-dir folder, copy it into the
// project, and say what the run was given.
if (mode === 'reference') {
  const at = args.indexOf('--add-dir');
  const dir = at >= 0 ? args[at + 1] : null;
  const rules = dir ? readFileSync(join(dir, 'rules.md'), 'utf8').trim() : '(no reference)';
  writeFileSync(join(process.cwd(), 'rules-from-legacy.md'), `${rules}\n`);
  const denies = (settings.permissions?.deny ?? []).filter((r) => r.startsWith('Edit('));
  out({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: `Prompt has reference: ${prompt.includes('## Reference projects (read only)')}. Edit denied: ${denies.length}. Rules: ${rules}`,
    num_turns: 1,
    total_cost_usd: 0,
    usage: {},
  });
  process.exit(0);
}

// Live text (D95): with --include-partial-messages, write an answer a few words at a time.
if (args.includes('--include-partial-messages')) {
  const delta = (text) =>
    out({
      type: 'stream_event',
      parent_tool_use_id: null,
      event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    });
  out({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start' } });
  // A sub-agent's text is not the answer.
  out({
    type: 'stream_event',
    parent_tool_use_id: 'toolu_1',
    event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'SUBAGENT' } },
  });
  const words = process.env.FAKE_STREAM_TEXT?.match(/\S+\s*/g) ?? [
    'The ',
    'answer ',
    'streams ',
    'live.',
  ];
  const pause = Number(process.env.FAKE_STREAM_MS ?? 150);
  for (const word of words) {
    delta(word);
    await new Promise((r) => setTimeout(r, pause));
  }
}
out({
  type: 'assistant',
  message: {
    content: [{ type: 'text', text: `Allowed: ${settings.permissions.allow.join(',')}` }],
  },
});

// Report the security-relevant setup, so tests can check it: which setting sources load,
// whether hooks are off, whether a secret leaked into the environment, and whether the
// repo's CLAUDE.md reached the prompt.
const sources = args[args.indexOf('--setting-sources') + 1];
out({
  type: 'assistant',
  message: {
    content: [
      {
        type: 'text',
        text: `Security: sources=${JSON.stringify(sources)} hooksOff=${settings.disableAllHooks === true} workerToken=${process.env.WORKLYN_WORKER_TOKEN ? 'LEAKED' : 'absent'} githubToken=${process.env.GH_TOKEN ? 'LEAKED' : 'absent'} claudeMd=${prompt.includes('# Project instructions') ? 'yes' : 'no'}`,
      },
    ],
  },
});

// Echo the first attached file's contents, so tests can see files reached the machine.
const attachedFile = /## Attached files\n[^\n]*\n- ([^\n]+)/.exec(prompt);
if (attachedFile) {
  const body = readFileSync(attachedFile[1].trim(), 'utf8').slice(0, 40);
  out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Attached: ' + body }] } });
}

// Echo the first project memory line, so tests can see memory reached the prompt.
const memoryLine = /## Project memory\n[^\n]*\n(- [^\n]+)/.exec(prompt);
if (memoryLine) {
  out({
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'Memory: ' + memoryLine[1] }] },
  });
}

// Echo the project map and the handoff from earlier goal tasks (D106).
if (prompt.includes('## Project map\n')) {
  out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Project map: yes' }] } });
}
const buildsOn = /## Work this task builds on\n[^\n]*\n\n### ([^\n]+)/.exec(prompt);
if (buildsOn) {
  out({
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'Builds on: ' + buildsOn[1] }] },
  });
}

// Echo the lockfiles to reinstall for (D105), so tests can see the note reached the prompt.
const reinstall = /## Reinstall dependencies first\n[^\n]*\n((?:- [^\n]+\n)+)/.exec(prompt);
if (reinstall) {
  const files = reinstall[1]
    .trim()
    .split('\n')
    .map((l) => l.slice(2))
    .join(',');
  out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Reinstall: ' + files }] } });
}

// Echo an imported project specialist, so tests can see it reached the prompt.
const specialist = /^## Project specialist: (.+)$/m.exec(prompt);
if (specialist) {
  out({
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'Specialist: ' + specialist[1] }] },
  });
}

// Designing an agent with the AI (D100): report its turn budget and whether the draft so far
// reached the prompt.
if (prompt.includes('design a reusable AI agent')) {
  const turns = args[args.indexOf('--max-turns') + 1];
  out({
    type: 'assistant',
    message: {
      content: [
        {
          type: 'text',
          text: `Designer: maxTurns=${turns} currentDraft=${prompt.includes('## Current draft') ? 'yes' : 'no'}`,
        },
      ],
    },
  });
}

// Echo the plugins switched on for this run.
if (settings.enabledPlugins) {
  out({
    type: 'assistant',
    message: {
      content: [
        { type: 'text', text: 'Plugins: ' + Object.keys(settings.enabledPlugins).join(',') },
      ],
    },
  });
}

// Echo the model and thinking budget an agent runs with (D73).
const modelAt = args.indexOf('--model');
if (modelAt >= 0 || process.env.MAX_THINKING_TOKENS) {
  const model = modelAt >= 0 ? args[modelAt + 1] : 'default';
  const thinking = process.env.MAX_THINKING_TOKENS ? 'deep' : 'normal';
  out({
    type: 'assistant',
    message: { content: [{ type: 'text', text: `Model: ${model}; thinking: ${thinking}` }] },
  });
}

// Echo the MCP servers we were given, so tests can see the generated config.
const mcpAt = args.indexOf('--mcp-config');
if (mcpAt >= 0) {
  const mcp = JSON.parse(readFileSync(args[mcpAt + 1], 'utf8'));
  out({
    type: 'assistant',
    message: { content: [{ type: 'text', text: `MCP: ${Object.keys(mcp.mcpServers).join(',')}` }] },
  });
}

// Busy briefly, then finishes as usual (D148: time to queue a note).
if (mode === 'brief-wait') {
  await new Promise((r) => setTimeout(r, 3_000));
}
if (mode === 'slow') {
  await new Promise((r) => setTimeout(r, 60_000));
}
// Half the work done, then busy (D139): a move must save progress.txt.
if (mode === 'write-then-wait') {
  writeFileSync(join(process.cwd(), 'progress.txt'), 'half done\n');
  out({
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'Wrote progress.txt, carrying on' }] },
  });
  await new Promise((r) => setTimeout(r, 60_000));
}

if (prompt.includes('Reviewer feedback')) {
  out({
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'Addressing reviewer feedback' }] },
  });
}

// Stops because only the person can help (D260); goes on once it has the answer.
if ((mode === 'asks' || mode === 'needs-key') && !prompt.includes('## Reviewer feedback')) {
  const ask =
    '```worklyn-proposal\n{"kind":"choices","question":"Which currency?","options":[{"label":"Dollars","description":"","recommended":true},{"label":"Riel","description":""}]}\n```';
  out({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result:
      mode === 'needs-key'
        ? 'It needs a key.\nNEEDS SECRET: SHOP_KEY'
        : `Told how to ask: ${prompt.includes("## If you can't go on without an answer")}.\n\n${ask}`,
    num_turns: 1,
  });
  process.exit(0);
}
if (mode === 'noop') {
  out({ type: 'result', subtype: 'success', is_error: false, result: 'Did nothing', num_turns: 1 });
  process.exit(0);
}

if (mode === 'fail') {
  out({
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    result: process.env.FAKE_FAIL_REASON ?? 'Boom',
    num_turns: 1,
  });
  process.exit(1);
}

// Manager mode: answer with a plan. FAKE_PLAN_MODE: "valid" (default), "invalid-once", "invalid".
if (prompt.includes('Plan this goal')) {
  const planMode = process.env.FAKE_PLAN_MODE ?? 'valid';
  const repairing = prompt.includes('previous answer was invalid');
  const valid = planMode === 'valid' || (planMode === 'invalid-once' && repairing);
  const plan = {
    summary: 'Build the API first, then the UI on top of it.',
    tasks: [
      {
        key: 'api',
        title: 'Build the API',
        role: 'backend',
        description: 'Add the endpoint.',
        acceptanceCriteria: ['Endpoint returns 200'],
        dependsOn: [],
        // FAKE_PLAN_QUICK=1: the Manager marks the API task as quick (D107).
        ...(process.env.FAKE_PLAN_QUICK && { quick: true }),
      },
      {
        key: 'ui',
        title: 'Build the UI',
        role: 'frontend',
        description: 'Add the page.',
        // FAKE_PLAN_SHAPE=parallel: no dependency, so both tasks edit hello.txt concurrently.
        dependsOn: process.env.FAKE_PLAN_SHAPE === 'parallel' ? [] : ['api'],
      },
    ],
  };
  out({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: valid
      ? `Here is the plan.\n\`\`\`json\n${JSON.stringify(plan)}\n\`\`\``
      : 'I could not decide.',
    num_turns: 2,
    total_cost_usd: 0.01,
    usage: { input_tokens: 5, output_tokens: 20 },
  });
  process.exit(0);
}

// A check of a goal's work (D261): FAKE_VERDICT the first time, FAKE_VERDICT_AGAIN after repairs.
if (prompt.includes('## End with your verdict')) {
  const again = prompt.includes('You checked this work before');
  const verdict = again
    ? (process.env.FAKE_VERDICT_AGAIN ?? 'APPROVE')
    : (process.env.FAKE_VERDICT ?? 'APPROVE');
  out({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: `Checked${again ? ' again' : ''}. hello.txt greets nobody by name.\n\n**VERDICT:** ${verdict}`,
    num_turns: 1,
    total_cost_usd: 0.001,
    usage: { input_tokens: 10, output_tokens: 5 },
  });
  process.exit(0);
}

const file = join(process.cwd(), 'hello.txt');
out({
  type: 'assistant',
  message: { content: [{ type: 'tool_use', id: 't1', name: 'Write', input: { file_path: file } }] },
});
writeFileSync(file, `Hello from the fake agent\nPrompt length: ${prompt.length}\n`);
out({
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'File written' }] },
});
out({
  type: 'assistant',
  message: {
    content: [
      { type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'npm test\necho done' } },
    ],
  },
});
out({
  type: 'user',
  message: {
    content: [
      {
        type: 'tool_result',
        tool_use_id: 't2',
        is_error: true,
        content: [{ type: 'text', text: 'no tests' }],
      },
    ],
  },
});
out({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result:
    (process.env.FAKE_RESULT_TEXT ?? 'Created hello.txt') +
    (process.env.FAKE_SECRET ? ` (key ${process.env.FAKE_SECRET})` : ''),
  num_turns: 3,
  total_cost_usd: 0.0123,
  usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 42 },
});
// Something left in the background ended: a second, short report (D262).
if (process.env.FAKE_LATE_NOTICE) {
  out({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'Done.',
    num_turns: 1,
    total_cost_usd: 0.02,
    usage: { input_tokens: 7, output_tokens: 1 },
  });
}
