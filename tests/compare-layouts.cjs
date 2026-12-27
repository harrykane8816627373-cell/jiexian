'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const { join, resolve } = require('node:path');
const { parseArgs } = require('node:util');
const { Worker, isMainThread, parentPort } = require('node:worker_threads');

// A separate JS realm per checkout keeps each solver's globals and JIT warm.
// The parent waits for each response before starting the other measurement.
if (!isMainThread) {
  const { createRunner } = require('./benchmark-layouts.cjs');
  let previous, run;
  parentPort.on('message', ({ name, count }) => {
    if (name !== previous) {
      previous = name;
      run = createRunner(name);
    }
    const { elapsed, detail } = run();
    const samples = [elapsed];
    for (let i = 1; i < count; i++) samples.push(run().elapsed);
    parentPort.postMessage({ samples, detail });
  });
} else {
  compare().catch((error) => { console.error(error); process.exitCode = 1; });
}

function median(samples) {
  const sorted = samples.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

async function compare() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    baseline: { type: 'string' },
    root: { type: 'string', default: join(__dirname, '..') },
    pairs: { type: 'string', default: '6' },
  } });
  assert.ok(values.baseline, 'Provide --baseline <checkout directory>');
  const pairs = Number(values.pairs);
  assert.ok(Number.isSafeInteger(pairs) && pairs > 0 && pairs % 2 === 0, '--pairs must be a positive even integer');
  const names = positionals.length ? positionals : [
    'open-corridor', 'interrupted-corridor', 'reflected-boundary-band', 'reflected-open-corridor',
    'tangent-rotor', 'blocked-rotor', 'fixed-crossing', 'replay-classic-4',
  ];
  const workers = [values.baseline, values.root].map((root) =>
    new Worker(__filename, { argv: ['--extended', '--root', resolve(root)] }));
  console.log(`Node ${process.version}, ${process.platform}/${process.arch}, ${pairs} alternating pairs, ms per solve`);
  try {
    for (const name of names) {
      const batch = ['replay-classic-4', 'blocked-rotor', 'fixed-crossing'].includes(name) ? 501 :
        name === 'tangent-rotor' ? 7 : 1;
      const times = [[], []];
      let detail;
      // Discard one batch for warm-up, then alternate AB and BA to balance order.
      for (let pair = -1; pair < pairs; pair++) {
        for (const i of pair > 0 && pair % 2 ? [1, 0] : [0, 1]) {
          workers[i].postMessage({ name, count: batch });
          const [result] = await once(workers[i], 'message');
          detail ??= result.detail;
          assert.equal(result.detail, detail, name + ' changed result');
          if (pair >= 0) times[i].push(median(result.samples));
        }
      }
      const [before, after] = times.map(median);
      const wins = times[1].filter((t, i) => t < times[0][i]).length;
      console.log(`${name}: ${before.toFixed(4)} -> ${after.toFixed(4)}, faster ${wins}/${pairs}, batch ${batch}, ${detail}`);
    }
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
}
