// Runs the shells in a process of their own (D233): a crash here never takes the app along.
import { fork } from 'node:child_process';
import { createRequire } from 'node:module';
import { atWork } from './parts.js';

const require = createRequire(import.meta.url);
const pty = require('node-pty');
const shells = new Map();
const send = (message) => process.parentPort.postMessage(message);

/** The programs in a shell's console (Windows): asked in a process of its own, as it has to be. */
const consoleOf = (pid) =>
  new Promise((resolve) => {
    const child = fork(require.resolve('node-pty/lib/conpty_console_list_agent.js'), [`${pid}`], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: 'ignore',
      windowsHide: true,
    });
    // It joins that console to look, so it sees itself too.
    child.on('message', (m) =>
      resolve((m?.consoleProcessList ?? []).filter((id) => id !== child.pid)),
    );
    child.on('error', () => resolve([]));
    child.on('exit', () => resolve([]));
  });

/** How many terminals run something (D241). */
async function busy() {
  const all = await Promise.all(
    [...shells.values()].map(async ({ shell, file }) =>
      atWork(file, process.platform === 'win32' ? await consoleOf(shell.pid) : shell.process),
    ),
  );
  send({ type: 'busy', count: all.filter(Boolean).length });
}

/** Much output at once (a long build) waits for the screen, instead of filling the memory. */
const MUCH = 400_000;
const LITTLE = 100_000;

function open({ id, file, args, cwd, env, cols, rows }) {
  let shell;
  try {
    shell = pty.spawn(file, args, {
      name: 'xterm-256color',
      cwd,
      env,
      cols,
      rows,
      useConpty: true,
      useConptyDll: true,
    });
  } catch (error) {
    send({ type: 'exit', id, code: -1, error: String(error?.message ?? error) });
    return;
  }
  const it = { shell, file, text: '', timer: null, waiting: 0, paused: false };
  shells.set(id, it);
  // What comes first goes out at once, so typing feels direct; what follows within a moment
  // goes together, so much output doesn't become many messages.
  const flush = () => {
    it.timer = null;
    if (!it.text) return;
    it.timer = setTimeout(flush, 5);
    it.waiting += it.text.length;
    send({ type: 'data', id, text: it.text });
    it.text = '';
    if (it.waiting > MUCH && !it.paused) {
      it.paused = true;
      shell.pause();
    }
  };
  shell.onData((text) => {
    it.text += text;
    if (!it.timer) flush();
  });
  shell.onExit(({ exitCode }) => {
    clearTimeout(it.timer);
    flush();
    clearTimeout(it.timer);
    shells.delete(id);
    send({ type: 'exit', id, code: exitCode });
  });
}

process.parentPort.on('message', ({ data: m }) => {
  if (m.type === 'open') return open(m);
  if (m.type === 'busy') return void busy();
  const it = shells.get(m.id);
  if (!it) return;
  try {
    if (m.type === 'input') it.shell.write(m.text);
    else if (m.type === 'size') it.shell.resize(m.cols, m.rows);
    else if (m.type === 'close') it.shell.kill();
    else if (m.type === 'read') {
      it.waiting = Math.max(0, it.waiting - m.count);
      if (it.paused && it.waiting < LITTLE) {
        it.paused = false;
        it.shell.resume();
      }
    }
  } catch {
    // It ended just now.
  }
});
