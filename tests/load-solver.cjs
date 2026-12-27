'use strict';

const { join } = require('node:path');

// Keep the worker's initialization order when running a checkout under Node.
// Z3 stays lazy so geometry benchmarks do not include WASM initialization.
module.exports = function loadSolver(root = join(__dirname, '..')) {
  for (const name of ['engine', 'planarity', 'solver-contact-repair', 'solver-obstacle-corridors',
    'solver-coupled-repair', 'solver-repair', 'solver-obstacles', 'puzzles', 'solver-search',
    'solver-relaxation', 'solver-breakout', 'solver-tracks', 'solver-regions', 'solver-geometry',
    'exact-solver', 'solver-length']) {
    require(join(root, name + '.js'));
  }
};
