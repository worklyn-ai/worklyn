// Runs the shells in a process of their own (D233): a crash here never takes the app along.
import { createRequire } from 'node:module';

const pty = createRequire(import.meta.url)('node-pty');
const shells = new Map();
const send = (message) => process.parentPort.postMessage(message);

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
  const it = { shell, text: '', timer: null, waiting: 0, paused: false };
  shells.set(id, it);
  const flush = () => {
    it.timer = null;
    if (!it.text) return;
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
    it.timer ??= setTimeout(flush, 5);
  });
  shell.onExit(({ exitCode }) => {
    clearTimeout(it.timer);
    flush();
    shells.delete(id);
    send({ type: 'exit', id, code: exitCode });
  });
}

process.parentPort.on('message', ({ data: m }) => {
  if (m.type === 'open') return open(m);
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
