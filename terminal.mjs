import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

// Keep input hidden from both the terminal display and readline history.
export function localTerminal() {
  let hidden = false;
  const output = new Writable({ write(chunk, _, done) { if (!hidden) process.stdout.write(chunk); done(); } });
  const rl = createInterface({ input: process.stdin, output, terminal: !!process.stdin.isTTY, historySize: 0 });
  return {
    question: text => rl.question(text),
    async secret(text) {
      if (!process.stdin.isTTY) throw Error('Use an interactive local terminal.');
      process.stdout.write(text);
      hidden = true;
      try { return await rl.question(''); }
      finally { hidden = false; process.stdout.write('\n'); }
    },
    close: () => rl.close()
  };
}
