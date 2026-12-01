import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

// Run the real command with both HTTP endpoints replaced by offline fixtures.
function runDoctor(manifestReply) {
  const entry = new URL('../doctor.mjs', import.meta.url);
  const script = `
    globalThis.fetch = async (url, options) => {
      if (url === 'https://flop.network/releases.json' && options.signal instanceof AbortSignal) {
        ${manifestReply}
      }
      if (url === 'http://127.0.0.1:4173/api/status') {
        console.log('Status requested');
        return Response.json({ models: [], profiles: [] });
      }
      throw Error('Unexpected request');
    };
    await import(${JSON.stringify(entry.href)});
  `;
  return spawnSync(process.execPath, ['--input-type=module', '--eval', script], { encoding: 'utf8' });
}

for (const [reason, reply] of [
  ['HTTP 403', 'return new Response(null, { status: 403 });'],
  ['ENOTFOUND', "throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });"],
  ['timed out', "throw new DOMException('timeout', 'TimeoutError');"],
  ['not valid JSON', "return new Response('<html>Access denied</html>');"]
]) {
  test('doctor identifies a manifest failure: ' + reason, () => {
    const result = runDoctor(reply);
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes('https://flop.network/releases.json'));
    assert.ok(result.stderr.includes(reason));
    assert.doesNotMatch(result.stdout, /Status requested/);
    assert.doesNotMatch(result.stderr, /Start the local dashboard/);
  });
}

test('doctor continues to onboarding diagnostics after a reachable manifest', () => {
  const result = runDoctor("return Response.json({ cli: { latest: '0.10.5' } });");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Release manifest: reachable[\s\S]*Status requested[\s\S]*Next step:/);
});
