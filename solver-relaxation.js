(function () {
  'use strict';

  const g = globalThis.Jiexian;
  const board = [[g.margin, g.width - g.margin], [g.margin, g.height - g.margin]];
  const angles = [0, Math.PI / 12, -Math.PI / 12, Math.PI / 6, -Math.PI / 6, Math.PI / 2];
  const bandAngles = Array.from({ length: 16 }, (_, i) => i * Math.PI / 8);
  const neighborDirections = [0, Math.PI / 7, -Math.PI / 7].map((angle) => [Math.cos(angle), Math.sin(angle)]);
  const compactFrame = [[240, 660], [90, 450]];

  const crossingGap = .08;

  function sideGap(a, b, p, q, i, j, k, l, gradient) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const px = p[0] - a[0], py = p[1] - a[1];
    const qx = q[0] - a[0], qy = q[1] - a[1];
    // |dx| + |dy| bounds the length from above. Leave extra room so that
    // near-tangent pairs still use the original normalized distance.
    const guard = 2 * crossingGap * (Math.abs(dx) + Math.abs(dy));
    const crossP = py * dx - px * dy, crossQ = qy * dx - qx * dy;
    if ((crossP > guard && crossQ > guard) || (crossP < -guard && crossQ < -guard)) return Infinity;
    const length = Math.hypot(dx, dy);
    const x = length ? dx / length : 1, y = length ? dy / length : 0;
    const left = py * x - px * y, right = qy * x - qx * y;
    const sign = Math.min(left, right) >= -Math.max(left, right) ? 1 : -1;
    const first = sign * left <= sign * right;
    const gap = sign * (first ? left : right);
    if (gradient && gap < crossingGap) {
      const t = length ? (first ? px * x + py * y : qx * x + qy * y) / length : .5;
      gradient.normal = [-y * sign, x * sign];
      gradient.terms = [[i, t - 1], [j, -t], [first ? k : l, 1]];
    }
    return gap;
  }

  // A list is immutable throughout one search. Flatten probe indices and
  // group consecutive constraints on the same point or directed edge. The
  // original order is significant for both summation and candidate ties.
  const schedules = new WeakMap();
  function schedule(records) {
    let cached = schedules.get(records);
    if (cached) return cached;
    const groups = [], probe = new Int32Array(records.length), reach = new Float64Array(records.length);
    let group;
    for (let row = 0; row < records.length; row++) {
      const { kind, vertices, distance } = records[row];
      const i = vertices[0], j = kind === 'distance' ? -1 : vertices[1];
      if (!group || group.i !== i || group.j !== j || group.kind !== kind) {
        group = { kind, i, j, start: row, end: row };
        groups.push(group);
      }
      group.end++;
      if (kind === 'distance' || kind === 'segment') {
        probe[row] = vertices[kind === 'distance' ? 1 : 2];
        reach[row] = distance + .15;
      }
    }
    cached = { groups, probe, reach };
    schedules.set(records, cached);
    return cached;
  }

  function residuals(records, points, limit = Infinity, active) {
    const { groups, probe, reach } = schedule(records);
    let cost = 0;
    for (const { kind, i, j, start, end } of groups) {
      const a = points[i], ax = a[0], ay = a[1];
      if (kind === 'distance') {
        for (let row = start; row < end; row++) {
          const b = points[probe[row]], x = ax - b[0], y = ay - b[1];
          const squared = x * x + y * y, d = reach[row];
          if (squared >= d * d) continue;
          const length = Math.sqrt(squared), deficit = d - length;
          if (deficit <= 0) continue;
          if (active) active.push(records[row], deficit, x, y, length, 0);
          cost += deficit * deficit;
          if (cost >= limit) return cost;
        }
        continue;
      }
      const b = points[j], dx = b[0] - ax, dy = b[1] - ay;
      if (kind === 'segment') {
        const squared = dx * dx + dy * dy;
        for (let row = start; row < end; row++) {
          const p = points[probe[row]], px = p[0] - ax, py = p[1] - ay;
          const t = squared ? g.clamp((px * dx + py * dy) / squared, 0, 1) : 0;
          const x = px - t * dx, y = py - t * dy;
          const gapSquared = x * x + y * y, d = reach[row];
          if (gapSquared >= d * d) continue;
          const length = Math.sqrt(gapSquared), deficit = d - length;
          if (deficit <= 0) continue;
          if (active) active.push(records[row], deficit, x, y, length, t);
          cost += deficit * deficit;
          if (cost >= limit) return cost;
        }
      } else if (kind === 'short') {
        for (let row = start; row < end; row++) {
          const { distance } = records[row];
          if (dx * dx + dy * dy <= distance * distance) continue;
          const length = Math.hypot(dx, dy), deficit = length - distance;
          if (deficit <= 0) continue;
          if (active) active.push(records[row], deficit, -dx, -dy, length, 0);
          cost += deficit * deficit;
          if (cost >= limit) return cost;
        }
      } else {
        for (let row = start; row < end; row++) {
          const nodes = records[row].vertices;
          const c = points[nodes[2]], d = points[nodes[3]];
          const first = sideGap(a, b, c, d);
          if (first >= crossingGap) continue;
          const second = sideGap(c, d, a, b);
          if (second >= crossingGap) continue;
          const deficit = crossingGap - Math.max(first, second);
          if (active) active.push(records[row], deficit, 0, 0, 0, first >= second ? 0 : 1);
          cost += deficit * deficit;
          if (cost >= limit) return cost;
        }
      }
    }
    return cost;
  }

  // Only accepted steps need derivative rows. Each contact stores the record,
  // deficit, displacement, length and projection (or the chosen crossing side).
  function linearize(active, points, add) {
    const gradient = {};
    for (let row = 0; row < active.length; row += 6) {
      const { kind, vertices } = active[row];
      const deficit = active[row + 1], length = active[row + 4], t = active[row + 5];
      const i = vertices[0], j = vertices[1], k = vertices[2], l = vertices[3];
      if (kind === 'crossing') {
        if (t) sideGap(points[k], points[l], points[i], points[j], k, l, i, j, gradient);
        else sideGap(points[i], points[j], points[k], points[l], i, j, k, l, gradient);
        add(deficit, gradient.normal, gradient.terms);
        continue;
      }
      let normal = length ? [active[row + 2] / length, active[row + 3] / length] : [1, 0];
      if (kind === 'segment') {
        // A tangent step at zero distance may leave the point on the segment.
        if (length <= 1e-10) {
          const dx = points[j][0] - points[i][0], dy = points[j][1] - points[i][1];
          const squared = dx * dx + dy * dy;
          if (squared) {
            const inv = (dx < 0 || dx === 0 && dy < 0 ? -1 : 1) / Math.sqrt(squared);
            normal = [-dy * inv, dx * inv];
          } else normal = [1, 0];
        }
        add(deficit, normal, [[i, t - 1], [j, -t], [k, 1]]);
      } else {
        add(deficit, normal, kind === 'short' ? [[i, -1], [j, 1]] : [[i, 1], [j, -1]]);
      }
    }
  }

  // Store the lower triangle contiguously. At most two rows per board
  // node (36 nodes) keeps the product well within 32 bits.
  const rowStart = (i) => (i * (i + 1)) >>> 1;

  function solvePositiveDefinite({ matrix, right: rhs }, damping, { lower, right, first }) {
    const n = rhs.length;
    // Factor in scratch space so the undamped system survives rejected steps.
    lower.set(matrix);
    for (let i = 0; i < n; i++) {
      const row = rowStart(i);
      // Cholesky cannot fill entries to the left of a row's first nonzero.
      let start = 0;
      while (start < i && lower[row + start] === 0) start++;
      first[i] = start;
      for (let j = start; j <= i; j++) {
        const other = rowStart(j);
        let value = lower[row + j] + (i === j ? damping : 0);
        for (let k = Math.max(start, first[j]); k < j; k++) value -= lower[row + k] * lower[other + k];
        lower[row + j] = i === j ? Math.sqrt(value) : value / lower[other + j];
      }
      let value = rhs[i];
      for (let j = start; j < i; j++) value -= lower[row + j] * right[j];
      right[i] = value / lower[row + i];
    }
    for (let i = n - 1; i >= 0; i--) {
      let value = right[i];
      for (let j = i + 1; j < n; j++) value -= lower[rowStart(j) + i] * right[j];
      right[i] = value / lower[rowStart(i) + i];
    }
    return right;
  }

  function buildNormalEquations(controls, records, coordinateCount) {
    const n = Math.min(records.length, controls.length);
    const matrix = new Float64Array(rowStart(n)), right = new Float64Array(n);
    if (records.length < controls.length) {
      // (JᵀJ + λI)⁻¹Jᵀ = Jᵀ(JJᵀ + λI)⁻¹. Factor in the smaller space.
      // Only rows sharing a coordinate have a nonzero dot product. Accumulate
      // each column's outer product in the original coordinate order.
      const columns = new Array(coordinateCount);
      records.forEach(({ deficit, support, values }, row) => {
        right[row] = deficit;
        for (let j = 0; j < support.length; j++) (columns[support[j]] ??= []).push(row, values[j]);
      });
      for (const column of columns) {
        if (!column) continue;
        for (let a = 0; a < column.length; a += 2) {
          const offset = rowStart(column[a]), value = column[a + 1];
          for (let b = 0; b <= a; b += 2) matrix[offset + column[b]] += value * column[b + 1];
        }
      }
      return { matrix, right };
    }
    const local = new Int32Array(coordinateCount);
    controls.forEach((i, column) => { local[i] = column; });
    for (const { deficit, support, values } of records) {
      for (let aIndex = 0; aIndex < support.length; aIndex++) {
        const j = local[support[aIndex]], a = values[aIndex];
        const row = rowStart(j);
        right[j] += a * deficit;
        matrix[row + j] += a * a;
        // Each pair contributes to just one entry in the stored triangle.
        for (let bIndex = 0; bIndex < aIndex; bIndex++) {
          const k = local[support[bIndex]];
          const entry = j > k ? row + k : rowStart(k) + j;
          matrix[entry] += a * values[bIndex];
        }
      }
    }
    return { matrix, right };
  }

  function excludeFrozen(rows, frozen) {
    const active = [];
    for (const row of rows) {
      const { support, values } = row;
      let first = 0;
      while (first < support.length && !frozen[support[first]]) first++;
      if (first === support.length) {
        active.push(row);
        continue;
      }
      const kept = { deficit: row.deficit, support: support.slice(0, first), values: values.slice(0, first) };
      for (let j = first + 1; j < support.length; j++) {
        if (frozen[support[j]]) continue;
        kept.support.push(support[j]);
        kept.values.push(values[j]);
      }
      if (kept.support.length) active.push(kept);
    }
    return active;
  }

  function buildDampedSystem(rows, size) {
    // Rows in different components share no free coordinates, so the normal equations decouple.
    return globalThis.JiexianSolverGeometry.components(rows, size).map(({ controls, records }) =>
      ({ controls, records, ...buildNormalEquations(controls, records, size) }));
  }

  function dampedStep(blocks, damping, scratch) {
    const delta = scratch.delta.fill(0);
    for (const block of blocks) {
      const { controls, records } = block;
      const solution = solvePositiveDefinite(block, damping, scratch);
      if (records.length < controls.length) {
        records.forEach(({ support, values }, row) => {
          for (let j = 0; j < support.length; j++) delta[support[j]] += values[j] * solution[row];
        });
      } else {
        controls.forEach((i, column) => { delta[i] = solution[column]; });
      }
    }
    return delta;
  }

  function improve(level, records, obstacles, start, iterations = 110) {
    const count = start.length, n = count * 2;
    const scratch = { lower: new Float64Array(rowStart(n)), right: new Float64Array(n),
      first: new Int32Array(n), delta: new Float64Array(n) };
    const frozen = new Uint8Array(n);
    const [[left, right], [top, bottom]] = board;
    let points = [...g.copy(start), ...obstacles], trial = [...g.copy(start), ...obstacles];
    let damping = .2;
    const active = [];
    let cost = residuals(records, points, Infinity, active);
    let rows, system;
    function addRow(deficit, normal, terms) {
      const support = [], values = [];
      // Every gradient has two or three terms. Insert the last term into
      // the ordered pair without calling a general sort for each contact.
      if (terms[0][0] > terms[1][0]) [terms[0], terms[1]] = [terms[1], terms[0]];
      if (terms.length === 3 && terms[1][0] > terms[2][0]) {
        [terms[1], terms[2]] = [terms[2], terms[1]];
        if (terms[0][0] > terms[1][0]) [terms[0], terms[1]] = [terms[1], terms[0]];
      }
      for (const [node, factor] of terms) {
        if (node >= count || level.ownership[node] === -1) continue;
        const dx = factor * normal[0], dy = factor * normal[1];
        if (dx !== 0) { support.push(2 * node); values.push(dx); }
        if (dy !== 0) { support.push(2 * node + 1); values.push(dy); }
      }
      if (support.length) rows.push({ deficit, support, values });
    }
    for (let i = 0; i < iterations; i++) {
      // Rejecting a step changes damping while keeping the current normal equations valid.
      if (!rows) {
        rows = [];
        // Accepted trials were scored against every constraint. Only positive
        // deficits contribute derivative rows, in their original order.
        if (cost < 1 && !g.hasConflict(level, points.slice(0, count))) return { points: points.slice(0, count), count: 0 };
        linearize(active, points, addRow);
        if (!rows.length) break;
        system = buildDampedSystem(rows, n);
      }
      // Freeze directions pointing out of the board at its boundary.
      frozen.fill(0);
      const delta = dampedStep(system, damping, scratch);
      for (let pass = 0; pass < 3; pass++) {
        let blocked = false;
        for (let j = 0; j < n; j++) {
          const axis = j % 2, value = points[Math.floor(j / 2)][axis];
          const [lo, hi] = board[axis];
          if (delta[j] < -1e-10 && value === lo || delta[j] > 1e-10 && value === hi) {
            frozen[j] = 1;
            blocked = true;
          }
        }
        if (!blocked) break;
        dampedStep(buildDampedSystem(excludeFrozen(rows, frozen), n), damping, scratch);
      }
      let peak = 1;
      for (let j = 0; j < n; j++) peak = Math.max(peak, Math.abs(delta[j]));
      const gain = Math.min(1, 42 / peak);
      for (let j = 0; j < count; j++) {
        if (level.ownership[j] === -1) continue;
        trial[j][0] = g.clamp(points[j][0] + gain * delta[2 * j], left, right);
        trial[j][1] = g.clamp(points[j][1] + gain * delta[2 * j + 1], top, bottom);
      }
      active.length = 0;
      const trialCost = residuals(records, trial, cost - 1e-8, active);
      if (trialCost < cost - 1e-8) {
        [points, trial] = [trial, points];
        cost = trialCost;
        rows = undefined;
        damping = Math.max(1e-5, damping / 2);
      } else {
        damping *= 5;
        if (damping > 10000) break;
      }
    }
    const candidate = points.slice(0, count);
    return { points: candidate, count: g.evaluate(level, candidate).count };
  }

  function neighborSeeds(level, points, neighbors) {
    const severity = new Float64Array(points.length);
    g.evaluate(level, points, (nodes, kind) => {
      if (kind === 'node-edge') {
        severity[nodes[0]] += 2;
        severity[nodes[1]] += 2;
        severity[nodes[2]]++;
      } else if (kind === 'edge-obstacle' || kind === 'nodes') {
        for (const node of nodes) severity[node]++;
      }
    });
    const order = points.map((_, i) => i).filter((i) => severity[i]).sort((a, b) => severity[b] - severity[a]);
    const spacing = g.clearances(level).nodes;
    const seeds = [];
    for (const i of order) {
      const [x, y] = points[i];
      const nearest = neighbors[i].map((j) => ({ point: points[j], length: g.distance(points[i], points[j]) }))
        .sort((a, b) => a.length - b.length);
      for (const { point: [u, v], length } of nearest) {
        const step = Math.min(.68 * length, length - spacing);
        if (step <= 0) continue;
        const dx = (u - x) * step / length, dy = (v - y) * step / length;
        for (const [c, s] of neighborDirections) {
          const next = points.slice();
          next[i] = [g.clamp(x + c * dx - s * dy, ...board[0]), g.clamp(y + s * dx + c * dy, ...board[1])];
          seeds.push(next);
        }
      }
    }
    return seeds;
  }

  function orientDrawing(drawing, angle, reflect = false) {
    const c = Math.cos(angle), s = Math.sin(angle);
    return drawing.map(([x, y]) => {
      const u = reflect ? -x : x;
      return [u * c - y * s, u * s + y * c];
    });
  }

  function drawingBounds(drawing) {
    return board.map((_, axis) => {
      const values = drawing.map((point) => point[axis]);
      return [Math.min(...values), Math.max(...values)];
    });
  }

  function fitDrawing(drawing, extent, bounds, points = drawing.map(() => [0, 0])) {
    for (let axis = 0; axis < 2; axis++) {
      const [a, b] = extent[axis], [lo, hi] = bounds[axis];
      for (let i = 0; i < drawing.length; i++) {
        const value = drawing[i][axis];
        points[i][axis] = a === b ? (lo + hi) / 2 : value === b ? hi : lo + (hi - lo) * (value - a) / (b - a);
      }
    }
    return points;
  }

  function attachmentSide(a, b, [x, y]) {
    return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
  }

  function sectionSeeds(level, points, section, links, axis, records, obstacles) {
    const indices = new Map(section.map((node, index) => [node, index]));
    const attachments = links.map((edge) => indices.get(edge.find((node) => indices.has(node))));
    if (attachments[0] === attachments[1]) return [];
    const outside = links.map((edge) => points[edge.find((node) => !indices.has(node))]);
    const edges = level.edges.filter((edge) => edge.every((node) => indices.has(node)))
      .map((edge) => edge.map((node) => indices.get(node)));
    // Give both attachment vertices a common outer side. The additional edge
    // guides drawing generation only and never enters the game's constraints.
    if (!edges.some((edge) => edge.every((i) => attachments.includes(i)))) edges.push(attachments);
    const drawings = globalThis.JiexianDrawing(section.length, edges) ?? [];
    const extent = drawingBounds(section.map((node) => points[node]));
    const { nodes, spacing, obstacleGap } = g.clearances(level);
    const padding = spacing + obstacleGap;
    const frames = [padding, padding + nodes].flatMap((extra) => [1, .68, 1.36].map((stretch) =>
      extent.map(([lo, hi], i) => {
        const middle = (lo + hi) / 2;
        const half = (hi - lo) / 2;
        const span = i === axis ? half + extra : half * stretch;
        return [Math.max(board[i][0], middle - span), Math.min(board[i][1], middle + span)];
      })));
    const ranked = [];
    for (const drawing of drawings) {
      const [a, b] = attachments.map((i) => drawing[i]);
      const sides = drawing.map((point) => attachmentSide(a, b, point));
      if (Math.min(...sides) < -1e-6 && Math.max(...sides) > 1e-6) continue;
      const inside = sides.findIndex((side) => Math.abs(side) > 1e-6);
      if (inside === -1) continue;
      for (let turn = 0; turn < 24; turn++) {
        for (const reflect of [false, true]) {
          const shape = orientDrawing(drawing, turn * (Math.PI / 12), reflect);
          const bounds = drawingBounds(shape);
          for (const frame of frames) {
            const placed = fitDrawing(shape, bounds, frame);
            const [u, v] = attachments.map((i) => placed[i]);
            const side = attachmentSide(u, v, placed[inside]);
            if (outside.some((point) => attachmentSide(u, v, point) * side >= 0)) continue;
            const trial = points.slice();
            section.forEach((node, i) => { trial[node] = placed[i]; });
            const limit = ranked[63]?.cost ?? Infinity;
            const cost = residuals(records, [...trial, ...obstacles], limit);
            if (cost >= limit) continue;
            ranked.push({ points: trial, cost });
            ranked.sort((first, last) => first.cost - last.cost);
            if (ranked.length > 64) ranked.pop();
          }
        }
      }
    }
    return ranked;
  }

  function repairSplit(level, problem, state) {
    const points = g.positions(level, state);
    let crossing;
    const { count } = g.evaluate(level, points, (nodes, kind) => { if (kind === 'crossing') crossing ??= nodes; });
    if (!crossing || count > 4) return null;
    const records = [...problem.parts, ...problem.retryParts].flatMap(({ records }) => records);
    const obstacles = problem.coordinates.slice(points.length);
    const seen = new Set();
    for (let axis = 0; axis < 2; axis++) {
      const sorted = points.map((_, i) => i).sort((a, b) => points[a][axis] - points[b][axis]);
      for (let cut = 4; cut <= sorted.length - 4; cut++) {
        const left = sorted.slice(0, cut), right = sorted.slice(cut).reverse();
        const section = [left, right].find((side) => crossing.every((node) => side.includes(node)));
        if (!section) continue;
        const members = new Set(section);
        const links = level.edges.filter(([a, b]) => members.has(a) !== members.has(b));
        if (links.length !== 2) continue;
        const key = [...members].sort((a, b) => a - b).join(',');
        if (seen.has(key)) continue;
        seen.add(key);
        for (const seed of sectionSeeds(level, points, section, links, axis, records, obstacles)) {
          const result = improve(level, records, obstacles, seed.points, 150);
          if (!result.count) return { status: 'solved',
            state: level.controls.map(({ members: [i] }) => result.points[i]), preserveRepair: true };
        }
        if (seen.size >= 3) return null;
      }
    }
    return null;
  }

  function seed(drawing, angle, reverse) {
    const rotated = orientDrawing(drawing, angle);
    const bounds = board.map(([lo, hi], axis) => {
      const width = hi - lo;
      const [start, end] = axis ? [.445, .995] : [.04, .91];
      return reverse ? [hi - width * end, hi - width * start] : [lo + width * start, lo + width * end];
    });
    return fitDrawing(rotated, drawingBounds(rotated), bounds);
  }

  function boundaryWindows(level) {
    const minimumSpan = 2 * g.clearances(level).nodes;
    const windows = [board];
    for (const [axis, [lo, hi]] of board.entries()) {
      const span = hi - lo;
      for (const direction of [-1, 1]) {
        const reach = ({ center, r }) => direction * center[axis] + r;
        const { center, r } = level.obstacles.reduce((a, b) => reach(a) >= reach(b) ? a : b);
        const cuts = [lo + .25 * span, lo + .5 * span, lo + .75 * span, center[axis], center[axis] - direction * .75 * r];
        for (const cut of new Set(cuts)) {
          const interval = direction < 0 ? [lo, cut] : [cut, hi];
          const width = interval[1] - interval[0];
          if (width < minimumSpan || width > .8 * span) continue;
          windows.push(axis === 0 ? [interval, board[1]] : [board[0], interval]);
        }
      }
    }
    return windows;
  }

  function boundarySeeds(level, drawings, records, obstacles) {
    // Invertible affine placement preserves crossings. Rank templates by clearance,
    // then restore every constraint during refinement and final validation.
    const distanceRecords = records.filter(({ kind }) => kind !== 'crossing');
    const windows = boundaryWindows(level);
    const starts = [];
    for (const drawing of drawings.slice(0, 5)) {
      const orientations = bandAngles.flatMap((angle) => [false, true].map((reflect) => {
        const points = orientDrawing(drawing, angle, reflect);
        return { points, extent: drawingBounds(points) };
      }));
      for (const window of windows) {
        const ranked = [];
        for (const { points, extent } of orientations) {
          const placed = fitDrawing(points, extent, window);
          const limit = ranked[3]?.cost ?? Infinity;
          const cost = residuals(distanceRecords, [...placed, ...obstacles], limit);
          if (cost >= limit) continue;
          ranked.push({ points: placed, cost });
          ranked.sort((a, b) => a.cost - b.cost);
          if (ranked.length > 4) ranked.pop();
        }
        starts.push(...ranked);
      }
    }
    return starts.sort((a, b) => a.cost - b.cost).slice(0, 32);
  }

  function bankGaps(level, axis, window) {
    const { nodes, spacing, obstacleGap } = g.clearances(level);
    const [low, high] = board[axis];
    const [start, end] = window;
    const other = 1 - axis;
    const ranges = level.obstacles.flatMap(({ center, r }) => {
      const reach = r + spacing + obstacleGap;
      const offset = Math.max(start - center[other], center[other] - end, 0);
      if (offset >= reach) return [];
      const span = Math.sqrt(reach * reach - offset * offset);
      return [{ center: center[axis], from: center[axis] - span, to: center[axis] + span }];
    }).sort((a, b) => a.center - b.center);
    const gaps = [];
    for (let i = 2; i <= ranges.length - 2; i++) {
      const from = Math.max(low, ...ranges.slice(0, i).map((range) => range.to));
      const to = Math.min(high, ...ranges.slice(i).map((range) => range.from));
      if (to - from >= .6 * nodes) gaps.push([from, to]);
    }
    return gaps;
  }

  function interiorBands(level) {
    const { nodes } = g.clearances(level);
    const bands = [];
    for (const [axis, [low, high]] of board.entries()) {
      // Start from a straight strip between two banks. Wider seed frames also
      // reach the bays between circles, where the numerical repair can fan out.
      for (const [from, to] of bankGaps(level, axis, board[1 - axis])) {
        const mid = (from + to) / 2;
        for (const offset of [0, -.6, .6]) {
          const center = mid + offset * nodes;
          for (const width of [2.42, 3.03, 3.79, 4.67, 5.67, 7.18]) {
            const reach = width * nodes / 2;
            const strip = [Math.max(low, center - reach), Math.min(high, center + reach)];
            bands.push(axis === 0 ? [strip, board[1]] : [board[0], strip]);
          }
        }
      }
    }
    return bands;
  }

  function interruptedPockets(level) {
    if (level.obstacles.length < 5) return [];
    const { nodes, spacing, obstacleGap } = g.clearances(level);
    const pockets = [];
    for (const [along, [lo, hi]] of board.entries()) {
      const transverse = 1 - along;
      const byWall = [[], []];
      for (const { center, r } of level.obstacles) {
        const reach = r + spacing + obstacleGap;
        const windows = [[lo, center[along] - reach], [center[along] + reach, hi]];
        for (const [side, window] of windows.entries()) {
          const length = window[1] - window[0];
          if (length < 4 * nodes) continue;
          for (const [from, to] of bankGaps(level, transverse, window)) {
            byWall[side].push({ along, window, center: (from + to) / 2, area: length * (to - from) });
          }
        }
      }
      for (const choices of byWall) pockets.push(...choices.sort((a, b) => b.area - a.area).slice(0, 1));
    }
    return pockets;
  }

  function pocketFrames(level, pockets) {
    const { nodes } = g.clearances(level);
    const frames = [];
    for (const { along, window, center } of pockets) {
      const [lo, hi] = board[1 - along];
      const [start, end] = window;
      for (const longitudinal of [window, [start, start + .8 * (end - start)], [end - .8 * (end - start), end]]) {
        for (const width of [3, 4, 5, 6]) {
          for (const offset of [0, -.6, .6]) {
            const mid = center + offset * nodes;
            const span = [Math.max(lo, mid - width * nodes / 2), Math.min(hi, mid + width * nodes / 2)];
            frames.push(along === 0 ? [longitudinal, span] : [span, longitudinal]);
          }
        }
      }
    }
    return frames;
  }

  function wallFrames(level) {
    const { nodes } = g.clearances(level);
    const frames = [];
    for (const [axis, [lo, hi]] of board.entries()) {
      const [start, end] = board[1 - axis];
      for (const span of [5, 6, 7, 8, 9, 10]) {
        const thickness = span * nodes;
        if (thickness > hi - lo) continue;
        for (const strip of [[lo, lo + thickness], [hi - thickness, hi]]) {
          const crossSections = [[start, end]];
          for (const trim of [.8 * nodes, 1.6 * nodes]) {
            crossSections.push([start + trim, end], [start, end - trim]);
          }
          for (const section of crossSections) frames.push(axis === 0 ? [strip, section] : [section, strip]);
        }
      }
    }
    return frames;
  }

  function bandSeeds(drawings, frames, records, obstacles, perDrawing = 8) {
    const starts = [];
    if (!drawings.length || !frames.length) return starts;
    const count = drawings[0].length;
    const trial = [...drawings[0].map(() => [0, 0]), ...obstacles];
    // A subset of nonnegative residuals is a lower bound. Screen each strip
    // against nearby disks before scoring all the node pairs and edges.
    const contacts = records.filter(({ vertices }) => vertices[vertices.length - 1] >= count);
    const strips = frames.map((frame) => ({
      frame,
      nearby: contacts.filter(({ vertices, distance }) => {
        const point = trial[vertices[vertices.length - 1]];
        return frame.every(([lo, hi], axis) => point[axis] >= lo - distance - .15 && point[axis] <= hi + distance + .15);
      }),
    }));
    for (const drawing of drawings) {
      const ranked = [];
      for (const angle of bandAngles) {
        for (const reflected of [false, true]) {
          const shape = orientDrawing(drawing, angle, reflected);
          const extent = drawingBounds(shape);
          for (const { frame, nearby } of strips) {
            fitDrawing(shape, extent, frame, trial);
            const limit = ranked[perDrawing - 1]?.cost ?? Infinity;
            if (limit < Infinity && residuals(nearby, trial, limit) >= limit) continue;
            const cost = residuals(records, trial, limit);
            if (cost >= limit) continue;
            ranked.push({ points: g.copy(trial.slice(0, count)), cost });
            ranked.sort((a, b) => a.cost - b.cost);
            if (ranked.length > perDrawing) ranked.pop();
          }
        }
      }
      starts.push(...ranked);
    }
    return starts.sort((a, b) => a.cost - b.cost);
  }

  function polishBand(level, records, obstacles, points) {
    let best = points;
    polishLength(level, records, obstacles, points, (candidate) => { best = candidate; });
    return best;
  }

  function repairBandStarts(level, records, obstacles, starts) {
    for (const { points } of starts) {
      const result = improve(level, records, obstacles, points, 150);
      if (!result.count) return polishBand(level, records, obstacles, result.points);
    }
    return null;
  }

  function repairBand(level, drawings, frames, records, obstacles, rankingRecords = records) {
    if (!frames.length || !drawings?.length) return null;
    const starts = bandSeeds(drawings, frames, rankingRecords, obstacles).slice(0, 48);
    return repairBandStarts(level, records, obstacles, starts);
  }

  function growBand(level, records, centers, starts) {
    const count = level.points.length;
    // Make space for the planar drawing first. Then restore the original
    // circles in smaller steps so the nearest contacts can move together.
    const stages = [.65, .75, .85, .925, .975].map((ratio) => {
      const obstacles = level.obstacles.map((disk) => ({ ...disk, r: disk.r * ratio }));
      const resized = records.map((record) => {
        const disk = record.vertices.find((node) => node >= count);
        if (disk === undefined) return record;
        const i = disk - count;
        return { ...record, distance: record.distance - (level.obstacles[i].r - obstacles[i].r) };
      });
      return { level: { ...level, obstacles }, records: resized };
    });
    stages.push({ level, records });
    for (const start of starts) {
      let result = start;
      for (const stage of stages) {
        result = improve(stage.level, stage.records, centers, result.points, 80);
        if (result.count) break;
      }
      if (!result.count) return polishBand(level, records, centers, result.points);
    }
    return null;
  }

  function corridorEdges(level, crossings) {
    const count = level.points.length;
    const key = ([a, b]) => Math.min(a, b) * count + Math.max(a, b);
    const contacts = new Map();
    for (const { nodes } of crossings) {
      for (const edge of [nodes.slice(0, 2), nodes.slice(2)]) {
        const index = key(edge);
        contacts.set(index, (contacts.get(index) ?? 0) + 1);
      }
    }
    // Build the embedding in a reproducible order. If one wire accounts for
    // most crossings, let the other wires determine the traversal first.
    const last = [...contacts].filter(([, hits]) => hits >= 4 && hits * 4 >= crossings.length * 3)
      .sort(([a, hitsA], [b, hitsB]) => hitsB - hitsA || a - b)[0]?.[0];
    return level.edges.map(([a, b]) => [Math.min(a, b), Math.max(a, b)])
      .sort((a, b) => Number(key(a) === last) - Number(key(b) === last) || key(a) - key(b));
  }

  function findCorridor(level, crossings, ...seeds) {
    const bands = interiorBands(level);
    const pockets = bands.length ? [] : interruptedPockets(level);
    if (!bands.length && !pockets.length) return recoverCorridor(level);
    const edges = corridorEdges(level, crossings);
    const ordered = { ...level, edges };
    const drawings = globalThis.JiexianDrawing(level.points.length, edges);
    if (!drawings?.length) return null;
    const geometry = globalThis.JiexianSolverGeometry.analyze(ordered, { forLength: true });
    if (geometry.unsat) return null;
    // A blockage can split a strip into shorter usable pockets. Pack the
    // entire graph first and translate it among the circles as one shape.
    if (pockets.length) return compactLayout(ordered, geometry, seeds, { drawings, pockets }) ?? recoverCorridor(level);
    const { part: { records }, coordinates } = geometry;
    const obstacles = coordinates.slice(level.points.length);
    const distanceRecords = records.filter(({ kind }) => kind !== 'crossing');
    const starts = bandSeeds(drawings, bands, distanceRecords, obstacles, 12).slice(0, 24);
    const points = repairBandStarts(ordered, records, obstacles, starts.slice(0, 6)) ??
      growBand(ordered, records, obstacles, starts);
    if (!points) return recoverCorridor(level);
    return { status: 'solved', state: level.controls.map(({ members: [i] }) => points[i]), preserveRepair: true };
  }

  function structuralDrawings(level) {
    const count = level.points.length;
    const neighbors = Array.from({ length: count }, () => []);
    for (const [a, b] of level.edges) {
      neighbors[a].push(b);
      neighbors[b].push(a);
    }
    // Refine degree classes by their neighborhoods. Equivalent vertices may
    // still tie, but most DFS choices then depend on the graph rather than labels.
    let classes = neighbors.map((adjacent) => adjacent.length);
    let size = new Set(classes).size;
    while (size < count) {
      const signatures = neighbors.map((adjacent, i) =>
        [classes[i], ...adjacent.map((node) => classes[node]).sort((a, b) => a - b)].join(','));
      const ordered = [...new Set(signatures)].sort();
      if (ordered.length === size) break;
      const rank = new Map(ordered.map((key, i) => [key, i]));
      classes = signatures.map((key) => rank.get(key));
      size = ordered.length;
    }
    const order = classes.map((_, i) => i).sort((a, b) => classes[a] - classes[b] || a - b);
    const index = new Int32Array(count);
    order.forEach((node, i) => { index[node] = i; });
    const edges = level.edges.map(([a, b]) => [Math.min(index[a], index[b]), Math.max(index[a], index[b])])
      .sort(([a, b], [c, d]) => a - c || b - d);
    return (globalThis.JiexianDrawing(count, edges) ?? []).slice(0, 6)
      .map((drawing) => level.points.map((_, node) => drawing[index[node]]));
  }

  function recoverCorridor(level) {
    if (level.obstacles.length < 6 || level.points.length < 20) return null;
    // Crowded banks may have no common gap at their full radii. Use smaller
    // circles to locate seed frames, then solve against the original circles.
    const relaxed = { ...level, obstacles: level.obstacles.map((disk) => ({ ...disk, r: .75 * disk.r })) };
    const frames = [...pocketFrames(level, interruptedPockets(relaxed)), ...interiorBands(relaxed)];
    if (!frames.length) return null;
    const model = globalThis.JiexianSolverGeometry.analyze(level, { forLength: true });
    if (model.unsat) return null;
    const { coordinates, part: { records } } = model;
    const obstacles = coordinates.slice(level.points.length);
    const clear = { ...level, obstacles: [] };
    const internal = records.filter(({ vertices }) => vertices.every((node) => node < level.points.length));
    const clearanceRecords = records.filter(({ kind }) => kind !== 'crossing');
    const targets = shortTargets(level);
    const drawings = structuralDrawings(level);
    for (const frame of [compactFrame, [[150, 750], [195, 345]]]) {
      const shapes = [];
      for (const drawing of drawings) {
        const fitted = fitDrawing(drawing, drawingBounds(drawing), frame);
        const legal = improve(clear, internal, [], fitted, 65);
        if (legal.count) continue;
        let points = legal.points;
        for (const caps of targets) points = shortenToCaps(clear, internal, [], points, caps, 30) ?? points;
        shapes.push(points);
      }
      if (!shapes.length) continue;
      const placements = [false, true].flatMap((reflect) => positionTemplates(level, shapes, records, obstacles, reflect))
        .sort((a, b) => a.estimate - b.estimate);
      const placed = placements.find(({ points }) => !g.evaluate(level, points).count)?.points ??
        repairBandStarts(level, records, obstacles, placements.slice(0, 4)) ??
        growBand(level, records, obstacles, bandSeeds(shapes, frames, clearanceRecords, obstacles, 4).slice(0, 10));
      if (placed) return { status: 'solved', state: level.controls.map(({ members: [i] }) => placed[i]), preserveRepair: true };
    }
    return null;
  }

  function separatingFaces(level) {
    const neighbors = level.points.map(() => new Set());
    for (const [a, b] of level.edges) {
      neighbors[a].add(b);
      neighbors[b].add(a);
    }
    const faces = [];
    for (const [a, adjacent] of neighbors.entries()) {
      const sides = [...adjacent].filter((node) => node > a).sort((u, v) => u - v);
      for (const [i, b] of sides.entries()) {
        for (const d of sides.slice(i + 1)) {
          if (neighbors[b].has(d)) continue;
          for (const c of [...neighbors[b]].sort((u, v) => u - v)) {
            if (c <= a || neighbors[a].has(c) || !neighbors[d].has(c)) continue;
            const nodes = [a, b, c, d];
            const seen = new Set(nodes);
            const components = [];
            for (const [node] of neighbors.entries()) {
              if (seen.has(node)) continue;
              const component = new Set([node]);
              seen.add(node);
              for (const u of component) {
                for (const v of neighbors[u]) {
                  if (seen.has(v)) continue;
                  seen.add(v);
                  component.add(v);
                }
              }
              components.push(component.size);
            }
            components.sort((u, v) => v - u);
            if (components[1] >= 5) faces.push({ nodes, size: components[1] });
          }
        }
      }
    }
    return faces.sort((a, b) => b.size - a.size).slice(0, 2);
  }

  function quadrilateralPockets(level) {
    const { nodes, spacing, obstacleGap } = g.clearances(level);
    const grid = Math.max(14, spacing);
    const sites = [];
    for (let x = board[0][0]; x <= board[0][1]; x += grid) {
      for (let y = board[1][0]; y <= board[1][1]; y += grid) {
        const point = [x, y];
        if (level.obstacles.every(({ center, r }) => g.distance(point, center) >= r + spacing + obstacleGap + .02)) {
          sites.push(point);
        }
      }
    }
    const visible = sites.map((a, i) => sites.flatMap((b, j) =>
      i !== j && g.distance(a, b) >= nodes + 1 && level.obstacles.every(({ center, r }) =>
        g.distanceToSegment(center, a, b) >= r + obstacleGap + .02) ? [j] : []));
    const links = visible.map((row) => new Set(row));
    let seed = 45;
    const pick = (choices) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return choices[Math.floor(seed / 2 ** 32 * choices.length)];
    };
    const ids = sites.map((_, i) => i);
    const tested = new Set();
    const pockets = [];
    const corner = nodes * nodes * .64;
    for (let attempt = 0; attempt < 40000 && ids.length; attempt++) {
      const corners = [pick(ids)];
      while (corners.length < 4 && visible[corners.at(-1)].length) corners.push(pick(visible[corners.at(-1)]));
      if (corners.length < 4 || !links[corners[0]].has(corners[3])) continue;
      const key = [...corners].sort((a, b) => a - b).join(',');
      if (tested.has(key)) continue;
      const polygon = corners.map((i) => sites[i]);
      if (polygon.every((p, i) => attachmentSide(p, polygon[(i + 1) % 4], polygon[(i + 2) % 4]) < -corner)) polygon.reverse();
      if (!polygon.every((p, i) => attachmentSide(p, polygon[(i + 1) % 4], polygon[(i + 2) % 4]) > corner)) continue;
      tested.add(key);
      const capacity = sites.filter((p) => polygon.every((a, i) => attachmentSide(a, polygon[(i + 1) % 4], p) >= 0)).length;
      if (capacity >= 19) pockets.push({ polygon, capacity });
    }
    return pockets.sort((a, b) => b.capacity - a.capacity).slice(0, 640);
  }

  function faceCoordinates(source, face) {
    const polygon = face.map((node) => source[node]);
    const [a, , b] = polygon;
    const side = Math.sign(attachmentSide(a, b, polygon[1]));
    if (!side || polygon.some((p, i) => Math.sign(attachmentSide(polygon[(i + 3) % 4], polygon[(i + 1) % 4], p)) !== side)) {
      return null;
    }
    // Keep the two triangles of the face together while mapping each side of
    // the diagonal by its own affine transformation.
    return source.map((point) => {
      const corner = Math.sign(attachmentSide(a, b, point)) === side ? 1 : 3;
      const c = polygon[corner];
      return { along: attachmentSide(a, c, point) / attachmentSide(a, c, b),
        across: attachmentSide(a, b, point) / attachmentSide(a, b, c), corner };
    });
  }

  function fitFace(coordinates, face, polygon) {
    const [a, , b] = polygon;
    const points = coordinates.map(({ along, across, corner }) => a.map((origin, axis) =>
      g.clamp(origin + along * (b[axis] - origin) + across * (polygon[corner][axis] - origin), ...board[axis])));
    face.forEach((node, i) => { points[node] = polygon[i]; });
    return points;
  }

  function placeSeparatingFaces(level, faces, crossings, current) {
    const pockets = quadrilateralPockets(level);
    if (!pockets.length) return null;
    const geometry = globalThis.JiexianSolverGeometry.analyze(level, { forLength: true });
    if (geometry.unsat) return null;
    const { part: { records }, coordinates } = geometry;
    const obstacles = coordinates.slice(level.points.length);
    const clearanceRecords = records.filter(({ kind }) => kind !== 'crossing');
    for (const scale of [.9, .85]) {
      // A feasible drawing with wider passages provides a different embedding
      // for the two sides. Every pocket and final repair uses the full circles.
      const relaxed = { ...level, obstacles: level.obstacles.map((disk) => ({ ...disk, r: disk.r * scale })) };
      const start = findCorridor(relaxed, crossings, current);
      if (!start) continue;
      const source = g.positions(relaxed, start.state);
      for (const { nodes } of faces) {
        const ranked = [];
        for (const face of [nodes, [...nodes.slice(1), nodes[0]]]) {
          const coords = faceCoordinates(source, face);
          if (!coords) continue;
          for (const { polygon } of pockets) {
            for (let i = 0; i < 4; i++) {
              for (const direction of [1, -1]) {
                const corners = face.map((_, j) => polygon[(i + direction * j + 4) % 4]);
                const points = fitFace(coords, face, corners);
                const limit = ranked[47]?.cost ?? Infinity;
                const cost = residuals(clearanceRecords, [...points, ...obstacles], limit);
                if (cost >= limit) continue;
                ranked.push({ points, cost });
                ranked.sort((a, b) => a.cost - b.cost);
                if (ranked.length > 48) ranked.pop();
              }
            }
          }
        }
        const points = repairBandStarts(level, records, obstacles, ranked);
        if (points) return { status: 'solved', state: level.controls.map(({ members: [i] }) => points[i]), preserveRepair: true };
      }
    }
    return null;
  }

  function reembedFaces(level, crossings, current) {
    if (level.obstacles.length < 6 || level.points.length < 20 || !supportsCompact(level) ||
        level.controls.length !== level.points.length) return null;
    const faces = separatingFaces(level);
    if (!faces.length) return null;
    // Sample the same pockets for a board and its reflection. Orient the
    // obstacle field by the midpoint of its outermost circle centers.
    const reflected = board.map(([lo, hi], axis) => {
      const centers = level.obstacles.map(({ center }) => center[axis]);
      const midpoint = Math.min(...centers) + Math.max(...centers);
      return axis === 0 ? midpoint < lo + hi : midpoint > lo + hi;
    });
    if (!reflected.some(Boolean)) return placeSeparatingFaces(level, faces, crossings, current);
    const reflect = (point) => point.map((value, axis) => reflected[axis] ?
      board[axis][0] + board[axis][1] - value : value);
    const oriented = { ...level, points: level.points.map(reflect),
      obstacles: level.obstacles.map((disk) => ({ ...disk, center: reflect(disk.center) })) };
    const answer = placeSeparatingFaces(oriented, faces, crossings, current.map(reflect));
    if (!answer) return null;
    const state = answer.state.map(reflect);
    return g.evaluate(level, g.positions(level, state)).count ? null : { ...answer, state };
  }

  function repair(level, problem, { starts = [], reembed = true, useBoundaryBands = false, restarts = 36, offer } = {}) {
    if (level.controls.length !== level.points.length || level.controls.some(({ kind }) => kind !== 'free')) return null;
    const records = [...problem.parts, ...problem.retryParts].flatMap(({ records }) => records);
    const obstacles = problem.coordinates.slice(level.points.length);
    const stateOf = (points) => level.controls.map(({ members: [i] }) => points[i]);
    function trySeed(start) {
      const outcome = improve(level, records, obstacles, start);
      if (outcome.count) offer?.(stateOf(outcome.points), outcome.count);
      return outcome;
    }
    let initial, partial;
    for (const state of new Set(starts)) {
      const start = g.positions(level, state);
      const result = trySeed(start);
      if (!result.count) return { status: 'solved', state: stateOf(result.points) };
      if (!initial) {
        initial = start;
        partial = result.points;
      }
    }
    let drawings;
    if (useBoundaryBands && level.obstacles.length) {
      drawings = globalThis.JiexianDrawing(level.points.length, level.edges);
      if (drawings?.length) {
        for (const { points } of boundarySeeds(level, drawings, records, obstacles)) {
          const result = trySeed(points);
          if (!result.count) return { status: 'solved', state: stateOf(result.points) };
        }
      }
    }
    if (initial && restarts) {
      const neighbors = level.points.map(() => []);
      for (const [a, b] of level.edges) {
        neighbors[a].push(b);
        neighbors[b].push(a);
      }
      // Try different directions at a stressed vertex using its incident edges.
      const seeds = [partial, initial].map((points) => neighborSeeds(level, points, neighbors));
      const rounds = Math.max(...seeds.map(({ length }) => length));
      let budget = restarts;
      for (let i = 0; budget && i < rounds; i++) {
        for (const nearby of seeds) {
          if (!nearby[i] || !budget) continue;
          budget--;
          const result = trySeed(nearby[i]);
          if (!result.count) return { status: 'solved', state: stateOf(result.points) };
        }
      }
    }
    if (!reembed) return null;
    drawings ??= globalThis.JiexianDrawing(level.points.length, level.edges);
    if (!drawings?.length) return null;
    const seeds = angles.flatMap((angle) => drawings.slice(0, 8).flatMap((drawing) =>
      [false, true].map((reverse) => seed(drawing, angle, reverse))));
    const ranked = seeds.map((points) => ({ points, cost: residuals(records, [...points, ...obstacles]) }))
      .sort((a, b) => a.cost - b.cost);
    for (const { points: start } of ranked.slice(0, 20)) {
      const result = trySeed(start);
      if (!result.count) return { status: 'solved', state: stateOf(result.points) };
    }
    return null;
  }

  function polishLength(level, records, obstacles, initial, offer) {
    let points = initial;
    let best = g.totalLength(level, points);
    for (const stride of [9, 4, 1.8, .75, .25, .08]) {
      for (let step = 0; step < 8; step++) {
        const gradient = points.map(() => [0, 0]);
        for (const [a, b] of level.edges) {
          const length = g.distance(points[a], points[b]);
          if (!length) continue;
          for (let axis = 0; axis < 2; axis++) {
            const force = (points[b][axis] - points[a][axis]) / length;
            gradient[a][axis] += force;
            gradient[b][axis] -= force;
          }
        }
        // Move all endpoints toward shorter edges, then repair the local contacts together.
        const trial = points.map((point, i) => level.ownership[i] === -1 ? point : point.map((value, axis) =>
          g.clamp(value + stride * gradient[i][axis], ...board[axis])));
        const candidate = improve(level, records, obstacles, trial, 14);
        if (candidate.count) break;
        const length = g.totalLength(level, candidate.points);
        if (length >= best - 1e-7) break;
        points = candidate.points;
        best = length;
        if (offer(points)) return true;
      }
    }
    return false;
  }

  function positionTemplates(level, drawings, records, obstacles, reflected = false) {
    const clearance = g.clearances(level).nodes;
    const count = level.points.length;
    const obstacleRecords = records.filter(({ vertices }) => vertices.some((i) => i >= count));
    const trial = [...Array.from({ length: count }, () => [0, 0]), ...obstacles];
    const [[left, right], [top, bottom]] = board;
    const placements = [];
    for (const drawing of drawings) {
      const length = g.totalLength(level, drawing);
      const rotations = [];
      for (const angle of bandAngles) {
        const rotated = orientDrawing(drawing, angle, reflected);
        const extent = drawingBounds(rotated);
        const [horizontal, vertical] = extent.map(([lo, hi], axis) => {
          const [wallLo, wallHi] = board[axis];
          const room = wallHi - wallLo - (hi - lo);
          if (room < 0) return [];
          const divisions = Math.min(32, Math.max(1, Math.ceil(room / clearance)));
          return Array.from({ length: divisions + 1 }, (_, i) => wallLo - lo + room * i / divisions);
        });
        let best = Infinity, points;
        for (const x of horizontal) {
          for (let i = 0; i < count; i++) trial[i][0] = g.clamp(rotated[i][0] + x, left, right);
          for (const y of vertical) {
            for (let i = 0; i < count; i++) trial[i][1] = g.clamp(rotated[i][1] + y, top, bottom);
            const cost = residuals(obstacleRecords, trial, best);
            if (cost >= best) continue;
            best = cost;
            points = trial.slice(0, count).map((point) => [...point]);
          }
        }
        if (points) rotations.push({ points, cost: best });
      }
      const nearest = rotations.sort((a, b) => a.cost - b.cost).slice(0, 3);
      // Retain room for different templates and favor short placements with shallow contacts.
      for (const { points, cost } of nearest) placements.push({ points, estimate: length + 2 * Math.sqrt(cost) });
    }
    return placements.sort((a, b) => a.estimate - b.estimate).slice(0, 10);
  }

  function anchoredPlacements(level, drawings, records, obstacles, anchors) {
    const placements = [];
    const angles = bandAngles.flatMap((angle) => [angle, angle + Math.PI / 16]);
    for (const drawing of drawings) {
      const orientations = [];
      for (const reflect of [false, true]) {
        for (const angle of angles) {
          const rotated = orientDrawing(drawing, angle, reflect);
          // A single anchor determines translation. For multiple anchors, align
          // their centroids before restoring each individual anchor exactly.
          const shift = board.map((_, axis) => anchors.reduce((sum, i) =>
            sum + level.points[i][axis] - rotated[i][axis], 0) / anchors.length);
          const points = rotated.map((point, i) => level.ownership[i] === -1 ? level.points[i] :
            point.map((value, axis) => g.clamp(value + shift[axis], ...board[axis])));
          const estimate = g.totalLength(level, points) + 2 * Math.sqrt(residuals(records, [...points, ...obstacles]));
          orientations.push({ points, estimate });
        }
      }
      placements.push(...orientations.sort((a, b) => a.estimate - b.estimate).slice(0, 4));
    }
    return placements.sort((a, b) => a.estimate - b.estimate).slice(0, 12);
  }

  function supportsCompact(level) {
    return level.obstacles.length > 0 && level.controls.length > 0 && level.controls.every(({ kind }) => kind === 'free');
  }

  function shortTargets(level) {
    const spacing = g.clearances(level).nodes;
    return [2.12, 1.52, 1.15, 1.005].map((ratio) =>
      level.edges.map((vertices) => ({ vertices, kind: 'short', distance: spacing * ratio })));
  }

  function shortenToCaps(level, records, obstacles, points, caps, repairIterations = 36) {
    const moved = improve(level, [...records, ...caps], obstacles, points, 65);
    const checked = moved.count ? improve(level, records, obstacles, moved.points, repairIterations) : moved;
    return checked.count ? null : checked.points;
  }

  function compact(level, model, state, offer, seeds = [], { drawings, pockets } = {}) {
    const { coordinates, part: { records } } = model;
    const obstacles = coordinates.slice(level.points.length);
    const anchors = level.points.flatMap((_, i) => level.ownership[i] === -1 ? [i] : []);
    let best = state && g.positions(level, state);
    let bestLength = best ? g.totalLength(level, best) : Infinity;
    function consider(points) {
      const length = g.totalLength(level, points);
      if (!Number.isFinite(length) || length >= bestLength - 1e-8 || g.evaluate(level, points).count) return false;
      best = points;
      bestLength = length;
      return offer(level.controls.map(({ members: [i] }) => points[i]));
    }
    const targets = shortTargets(level);

    function trySeed(start) {
      let points = start;
      for (const caps of targets) {
        const checked = shortenToCaps(level, records, obstacles, points, caps);
        if (!checked) continue;
        points = checked;
        if (consider(points)) return true;
      }
      return false;
    }

    if (best && trySeed(best)) return;
    drawings ??= globalThis.JiexianDrawing(level.points.length, level.edges);
    const clear = anchors.length ? g.createLevel({ ...level, obstacles: [],
      controls: level.points.map((point, i) => g.free(i, point)) }) : { ...level, obstacles: [] };
    const internal = anchors.length ? globalThis.JiexianSolverGeometry.analyze(clear, { forLength: true }).part.records :
      records.filter(({ vertices }) => vertices.every((i) => i < level.points.length));
    // Pack the graph before placing it among the circles, so an obstacle
    // inside a cycle of the current layout cannot keep that cycle stretched.
    const starts = best ? [best] : [...new Set(seeds)].map((start) => g.positions(level, start));
    function packTemplate(points) {
      for (const caps of targets) points = shortenToCaps(clear, internal, [], points, caps) ?? points;
      if (g.evaluate(clear, points).count) return null;
      polishLength(clear, internal, [], points, (shorter) => { points = shorter; });
      return points;
    }
    function tryPlacements(templates) {
      const placements = anchors.length ? anchoredPlacements(level, templates, records, obstacles, anchors) :
        positionTemplates(level, templates, records, obstacles);
      if (!best && placements.some(({ points }) => consider(points))) return true;
      if (placements.some(({ points }) => consider(points) || trySeed(points))) return true;
      if (!pockets || !templates.length) return false;
      const reflected = positionTemplates(level, templates, records, obstacles, true);
      if (reflected.some(({ points }) => consider(points) || trySeed(points))) return true;
      const distanceRecords = records.filter(({ kind }) => kind !== 'crossing');
      const fitted = bandSeeds(templates, pocketFrames(level, pockets), distanceRecords, obstacles, 12).slice(0, 20);
      const placed = repairBandStarts(level, records, obstacles, fitted.slice(0, 6)) ??
        growBand(level, records, obstacles, [...placements, ...reflected, ...fitted]);
      return placed && consider(placed);
    }
    const templates = [...(drawings?.slice(0, 5) ?? []), ...starts];
    const floating = templates.map((drawing) => packTemplate(fitDrawing(drawing, drawingBounds(drawing), compactFrame)))
      .filter(Boolean);
    if (tryPlacements(floating) || pockets) return;

    if (!best && !anchors.length) {
      const bands = interiorBands(level);
      const corridor = repairBand(level, drawings, bands, records, obstacles);
      if (corridor && consider(corridor)) return;
      if (!bands.length && level.obstacles.length >= 4) {
        // A longer layout can reach along an outside wall when the interior is crowded.
        const distanceRecords = records.filter(({ kind }) => kind !== 'crossing');
        const alongWall = repairBand(level, drawings, wallFrames(level), records, obstacles, distanceRecords);
        if (alongWall && consider(alongWall)) return;
      }
      // If the first aspect ratio jams, restore clearances before shortening.
      // Preserve the original drawing as one start and try wider and taller fits.
      const frames = [null, [[90, 810], [96, 444]], [compactFrame[0], board[1]], [[170, 730], board[1]]];
      const extraShapes = [...starts, ...(drawings?.slice(0, 2) ?? [])];
      for (const frame of frames) {
        for (const shape of frame ? extraShapes : starts) {
          const placed = frame ? fitDrawing(shape, drawingBounds(shape), frame) : shape;
          const legal = improve(clear, internal, [], placed, 80);
          if (legal.count) continue;
          const points = packTemplate(legal.points);
          if (points && tryPlacements([points])) return;
        }
      }
    }

    if (best && polishLength(level, records, obstacles, best, consider)) return;
    if (anchors.length) return;
    const polished = best;
    const bands = drawings?.length ? boundarySeeds(level, drawings, records, obstacles).slice(0, 10) : [];
    if (bands.some(({ points }) => trySeed(points))) return;
    if (best !== polished) polishLength(level, records, obstacles, best, consider);
  }

  function findCompact(level, ...seeds) {
    if (!supportsCompact(level)) return null;
    const model = globalThis.JiexianSolverGeometry.analyze(level, { forLength: true });
    if (model.unsat) return null;
    return compactLayout(level, model, seeds);
  }

  function compactLayout(level, model, seeds, options) {
    let result = null;
    compact(level, model, null, (state) => {
      result = { status: 'solved', state, preserveRepair: true };
      return true;
    }, seeds, options);
    return result;
  }

  globalThis.JiexianSolverRelaxation = { repair, repairSplit, findCorridor, reembedFaces, compact, findCompact, supportsCompact };
})();
