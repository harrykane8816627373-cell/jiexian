(function () {
  'use strict';

  const g = globalThis.Jiexian;
  const trackSolver = globalThis.JiexianSolverTracks;
  const regions = globalThis.JiexianSolverRegions;
  const min = (a, b) => a < b ? a : b;
  const max = (a, b) => a > b ? a : b;
  const square = (x) => x * x;
  const vector = (a, b) => a.map((x, i) => x - b[i]);
  const dot = ([x, y], [u, v]) => x * u + y * v;
  const cross = ([x, y], [u, v]) => x * v - y * u;
  const norm = (v) => dot(v, v);
  const opposite = (a, b) => a < 0n && b > 0n || a > 0n && b < 0n;

  function floorSqrt(squared) {
    const root = trackSolver.ceilSqrt(squared);
    return root * root === squared ? root : root - 1n;
  }

  function segmentDistanceSquared(point, a, b) {
    const ab = vector(b, a), ap = vector(point, a);
    const projection = dot(ap, ab);
    if (projection <= 0n) return [norm(ap), 1n];
    const length = norm(ab);
    if (projection >= length) return [norm(vector(point, b)), 1n];
    return [square(cross(ab, ap)), length];
  }

  function compareSumOfRoots(a, b, squaredLimit) {
    const gap = squaredLimit - a - b;
    if (gap < 0n) return 1;
    const difference = 4n * a * b - square(gap);
    return difference > 0n ? 1 : difference < 0n ? -1 : 0;
  }

  function orbitClear(center, point, a, b, distance) {
    const [near, denominator] = segmentDistanceSquared(center, a, b);
    const far = max(norm(vector(a, center)), norm(vector(b, center))) * denominator;
    const radius = norm(vector(point, center)) * denominator;
    const limit = square(distance) * denominator;
    // Rotating the whole segment fills an annulus. Its farthest closest-point
    // distance from the probe equals the probe radius plus the inner radius.
    if (compareSumOfRoots(radius, near, limit) < 0) return -1;
    if (compareSumOfRoots(radius, limit, near) <= 0 || compareSumOfRoots(far, limit, radius) <= 0) return 1;
    return 0;
  }

  function scaledDecimals(values) {
    // Interpret the same shortest decimals used by the exact SMT model.
    const integers = new Map(), fractions = [];
    let places = 6;
    for (const value of new Set(values)) {
      if (Number.isSafeInteger(value)) {
        integers.set(value, BigInt(value));
        continue;
      }
      const [mantissa, exponent = '0'] = String(value).split('e');
      const [whole, fraction = ''] = mantissa.split('.');
      const decimals = fraction.length - Number(exponent);
      places = Math.max(places, decimals);
      fractions.push([value, BigInt(whole + fraction), decimals]);
    }
    const scale = 10n ** BigInt(places);
    for (const [value, digits] of integers) integers.set(value, digits * scale);
    for (const [value, digits, decimals] of fractions) {
      integers.set(value, digits * 10n ** BigInt(places - decimals));
    }
    return (value) => integers.get(value);
  }

  const boxUnion = (a, b) => a.map(([lo, hi], axis) => [min(lo, b[axis][0]), max(hi, b[axis][1])]);
  const pointBox = (p) => p.map((x) => [x, x]);
  const axisGap = (a, b) => a[0] > b[1] ? a[0] - b[1] : b[0] > a[1] ? b[0] - a[1] : 0n;

  function motionBoxes(level, points, linear, units) {
    const margin = units(g.margin);
    const board = [[margin, units(g.width - g.margin)], [margin, units(g.height - g.margin)]];
    const boxes = points.map(pointBox);
    level.controls.forEach((control, i) => {
      const { kind, members } = control;
      if (kind === 'rail') {
        boxes[members[0]] = trackSolver.motionBox(linear[i]);
      } else if (kind === 'rotor') {
        const center = control.center.map(units);
        for (const member of members) {
          const r = trackSolver.ceilSqrt(norm(vector(points[member], center)));
          boxes[member] = center.map((x) => [x - r, x + r]);
        }
      } else {
        const bounds = kind === 'free' ? board : control.sum.map((sum, axis) => {
          const s = units(sum);
          const [lo, hi] = board[axis];
          return [max(lo, s - hi), min(hi, s - lo)];
        });
        for (const member of members) boxes[member] = bounds;
      }
    });
    return boxes;
  }

  function constantClear(kind, vertices, distance) {
    const [a, b, p, q] = vertices;
    if (kind === 'distance') return norm(vector(a, b)) >= square(distance);
    if (kind === 'crossing') {
      const ab = vector(b, a), ap = vector(p, a);
      const pq = vector(q, p);
      return !opposite(cross(ab, ap), cross(ab, vector(q, a))) ||
        !opposite(cross(pq, vector(a, p)), cross(pq, vector(b, p)));
    }
    const [numerator, denominator] = segmentDistanceSquared(p, a, b);
    return numerator >= square(distance) * denominator;
  }

  function obstacleBarrier(level, points, boxes, units, edgeLimits) {
    if (!edgeLimits.length || !level.edges.length) return false;
    const lower = units(g.margin);
    const board = [[lower, units(g.width - g.margin)], [lower, units(g.height - g.margin)]];
    // An overlapping chain must cover more than the full span on one axis.
    // Tangencies are playable, so equality cannot certify a barrier.
    let span = 0n;
    for (const radius of edgeLimits) span += 2n * units(radius);
    if (span <= min(board[0][1], board[1][1]) - lower) return false;
    const onBoard = (box) => box.every(([lo, hi], axis) => lo >= board[axis][0] && hi <= board[axis][1]);
    const count = level.points.length;
    const neighbors = Array.from({ length: count }, () => []);
    const inside = boxes.slice(0, count).map(onBoard);
    for (const [a, b] of level.edges) {
      if (!inside[a] || !inside[b]) continue;
      neighbors[a].push(b);
      neighbors[b].push(a);
    }
    const disks = points.slice(count).map((center, i) => ({ center, radius: units(edgeLimits[i]), links: [] }))
      .filter(({ center }) => onBoard(pointBox(center)));
    disks.forEach((disk, i) => {
      for (let j = 0; j < i; j++) {
        const other = disks[j];
        if (norm(vector(disk.center, other.center)) >= square(disk.radius + other.radius)) continue;
        disk.links.push(j);
        other.links.push(i);
      }
    });

    function spans(axis, left, right) {
      const across = 1 - axis;
      const [lo, hi] = board[across];
      const eligible = disks.map(({ center }) => left < center[axis] && center[axis] < right);
      const reachable = new Set();
      disks.forEach(({ center, radius }, i) => {
        if (eligible[i] && center[across] - lo < radius) reachable.add(i);
      });
      // The center-to-center segments of an overlapping chain are forbidden
      // points. A chain joining the other two sides separates these domains.
      for (const i of reachable) {
        const { center, radius, links } = disks[i];
        if (hi - center[across] < radius) return true;
        for (const j of links) if (eligible[j]) reachable.add(j);
      }
      return false;
    }

    const visited = new Set();
    for (let i = 0; i < count; i++) {
      if (!neighbors[i].length || visited.has(i)) continue;
      const connected = new Set([i]);
      for (const j of connected) {
        visited.add(j);
        for (const other of neighbors[j]) connected.add(other);
      }
      for (const axis of [0, 1]) {
        let left = board[axis][1], right = board[axis][0];
        for (const j of connected) {
          left = min(left, boxes[j][axis][1]);
          right = max(right, boxes[j][axis][0]);
        }
        if (left < right && spans(axis, left, right)) return true;
      }
    }
    return false;
  }

  function components(records, count) {
    if (!records.length) return [];
    const parent = new Int32Array(count);
    for (let i = 0; i < count; i++) parent[i] = i;
    const root = (i) => {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]];
        i = parent[i];
      }
      return i;
    };
    for (const { support } of records) {
      const first = root(support[0]);
      for (let i = 1; i < support.length; i++) parent[root(support[i])] = first;
    }
    // Each coordinate belongs to one component. One shared bitmap preserves
    // first-appearance order without allocating a Set for every small block.
    const seen = new Uint8Array(count), byRoot = new Array(count), groups = [];
    for (const record of records) {
      const i = root(record.support[0]);
      let part = byRoot[i];
      if (!part) {
        part = byRoot[i] = { controls: [], records: [] };
        groups.push(part);
      }
      for (const index of record.support) {
        if (seen[index]) continue;
        seen[index] = 1;
        part.controls.push(index);
      }
      part.records.push(record);
    }
    return groups.sort((a, b) => a.controls.length - b.controls.length || a.records.length - b.records.length);
  }

  function solveTrackComponents(parts, rails, tracks, spacing, points, owners) {
    const packed = new Map(), unresolved = [], retryParts = [];
    const seen = new Set();
    function saveSlots(track, slots) {
      track.members.forEach((index, i) => packed.set(index, [trackSolver.approximateParameter(rails[index], slots[i])]));
    }
    for (const part of parts) {
      const byDirection = new Map();
      const involved = new Set(part.controls);
      for (const index of part.controls) {
        const track = rails[index]?.track;
        if (!track) continue;
        seen.add(track);
        if (!byDirection.has(track.orientation)) byDirection.set(track.orientation, new Set());
        byDirection.get(track.orientation).add(track);
      }
      const allParallel = byDirection.size === 1 && part.controls.every((index) =>
        rails[index] && rails[index].track.members.every((member) => involved.has(member)));
      const canUse = allParallel && part.records.every((record) => trackSolver.supports(record, rails, points, owners));
      let solved = false;
      for (const trackSet of byDirection.values()) {
        // Residual geometry can only add restrictions. A failed relaxed schedule still proves UNSAT.
        if (!canUse && trackSet.size < 2) continue;
        const chain = [...trackSet];
        const result = trackSolver.solveParallel(chain, spacing, canUse);
        if (result.status === 'unsat') return null;
        if (result.status === 'solved') {
          chain.forEach((track, i) => saveSlots(track, result.sequences[i]));
          solved = true;
        }
      }
      (solved ? retryParts : unresolved).push(part);
    }
    for (const track of tracks) {
      if (seen.has(track)) continue;
      const result = trackSolver.solveParallel([track], spacing, true);
      saveSlots(track, result.sequences?.[0] ?? track.relaxedSlots);
    }
    return { packed, retryParts, parts: unresolved };
  }

  function analyze(level, { forLength = false } = {}) {
    const count = level.points.length;
    const clearance = g.clearances(level);
    const nodeLimits = level.obstacles.map(({ r }) => r + clearance.spacing + clearance.obstacleGap);
    const edgeLimits = level.obstacles.map(({ r }) => r + clearance.obstacleGap);
    const coordinates = [...level.points, ...level.obstacles.map(({ center }) => center)];
    const controlCoordinates = level.controls.flatMap(({ a, b, center, sum }) =>
      [...(a ?? []), ...(b ?? []), ...(center ?? []), ...(sum ?? [])]);
    const units = scaledDecimals([1, ...coordinates.flat(), ...controlCoordinates, ...nodeLimits, ...edgeLimits,
      g.margin, g.width - g.margin, g.height - g.margin, clearance.nodes, clearance.nodeEdge]);
    const points = coordinates.map((p) => p.map(units));
    const owners = points.map((_, i) => i < count ? level.ownership[i] : -1);
    const spacing = units(clearance.nodes);
    const tracksData = trackSolver.buildTracks(level, points, owners, units, spacing, nodeLimits, units(clearance.nodeEdge));
    if (!tracksData) return { unsat: true };
    const { rails, tracks } = tracksData;
    const boxes = motionBoxes(level, points, rails, units);
    if (boxes.some((box) => box.some(([lo, hi]) => lo > hi))) return { unsat: true };
    if (obstacleBarrier(level, points, boxes, units, edgeLimits)) return { unsat: true, reason: 'obstacle-barrier' };
    const edgeBoxes = level.edges.map(([a, b]) => boxUnion(boxes[a], boxes[b]));
    const rotorCenters = level.controls.map(({ kind, center }) => kind === 'rotor' ? center.map(units) : null);
    const records = [];
    let unsat = false;
    function include(kind, vertices, lhs, rhs, distance) {
      const dx = axisGap(lhs[0], rhs[0]), dy = axisGap(lhs[1], rhs[1]);
      const d = distance === undefined ? 0n : units(distance);
      if (kind === 'crossing' ? dx || dy : square(dx) + square(dy) >= square(d)) return;
      const support = [...new Set(vertices.map((i) => owners[i]).filter((i) => i !== -1))];
      const rigid = support.length === 1 && level.controls[support[0]].kind === 'rotor' &&
        vertices.every((i) => owners[i] === support[0]);
      if (!support.length || rigid) {
        if (!constantClear(kind, vertices.map((i) => points[i]), d)) unsat = true;
        return;
      }
      const rotor = support.length === 1 && rotorCenters[support[0]];
      if (rotor) {
        const [a, b, c] = vertices;
        let clear = 0;
        if (kind === 'distance' && (owners[a] === -1 || owners[b] === -1)) {
          const [moving, fixed] = owners[a] === -1 ? [b, a] : [a, b];
          clear = orbitClear(rotor, points[fixed], points[moving], points[moving], d);
        } else if (kind === 'segment' && owners[a] === owners[b] && owners[c] === -1) {
          clear = orbitClear(rotor, points[c], points[a], points[b], d);
        }
        if (clear === -1) unsat = true;
        if (clear) return;
      }
      records.push({ kind, vertices, distance, support });
    }
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < i; j++) include('distance', [i, j], boxes[i], boxes[j], clearance.nodes);
      nodeLimits.forEach((d, j) => include('distance', [i, count + j], boxes[i], boxes[count + j], d));
    }
    level.edges.forEach(([a, b], i) => {
      for (let j = 0; j < count; j++) {
        if (j !== a && j !== b) include('segment', [a, b, j], boxes[j], edgeBoxes[i], clearance.nodeEdge);
      }
      edgeLimits.forEach((d, j) => include('segment', [a, b, count + j], boxes[count + j], edgeBoxes[i], d));
      for (let j = 0; j < i; j++) {
        const [c, d] = level.edges[j];
        if (a !== c && a !== d && b !== c && b !== d) include('crossing', [a, b, c, d], edgeBoxes[i], edgeBoxes[j]);
      }
    });
    if (unsat) return { unsat };

    const railBounds = rails.map((rail) => rail && trackSolver.parameterBounds(rail));
    // Feasibility may pick a convenient packing. Length minimization must keep all packings.
    if (forLength) return { coordinates, railBounds, part: { controls: level.controls.map((_, i) => i), records } };
    const parts = components(records, level.controls.length);
    const result = solveTrackComponents(parts, rails, tracks, spacing, points, owners);
    if (!result) return { unsat: true };
    const region = regions.tighten(level, result.parts, boxes, points, owners, units, railBounds);
    if (!region) return { unsat: true };
    for (const [index, value] of region.packed) result.packed.set(index, value);
    return { ...result, coordinates, railBounds, parts: region.parts, retryParts: [...result.retryParts, ...region.retry] };
  }

  function obstacleDetour(a, b, disks) {
    const axis = vector(b, a);
    const squaredLength = norm(axis);
    const length = floorSqrt(squaredLength);
    let bound = length;
    for (const [center, radius] of disks) {
      const start = vector(a, center);
      const end = vector(b, center);
      const alongStart = dot(start, axis);
      const alongEnd = dot(end, axis);
      if (alongStart >= 0n || alongEnd <= 0n) continue;
      // The path crosses the perpendicular through the disk center. Its
      // lateral displacement there is at least the gap to the nearer exit.
      const side = cross(axis, start);
      const gap = radius * length - max(side, -side);
      if (gap <= 0n) continue;
      const first = floorSqrt((square(alongStart) + square(gap)) / squaredLength);
      const last = floorSqrt((square(alongEnd) + square(gap)) / squaredLength);
      bound = max(bound, first + last);
    }
    return bound;
  }

  function enclosedNodeBounds(neighbors, weights, spacing) {
    if (weights.length < 6 || weights.length > 3 * neighbors.length - 6) return [];
    // The visible angles around an enclosed node sum to at least one turn.
    // With endpoint spacing d, a side of length l <= 2d subtends at most
    // 2 asin(l / (2d)). Secant bounds give the two minimum perimeters.
    const fourPerimeter = 5n * spacing;
    const fivePerimeter = 4n * spacing + floorSqrt(3n * square(spacing));
    const candidates = [];
    const edgeTo = neighbors.map((list) => new Map(list.map(([node, , edge]) => [node, edge])));
    for (const [start, adjacent] of edgeTo.entries()) {
      for (let end = start + 1; end < edgeTo.length; end++) {
        const shared = [...adjacent.keys()].filter((node) => edgeTo[end].has(node));
        if (shared.length < 2) continue;
        const twoEdges = (node) => [adjacent.get(node), edgeTo[end].get(node)];
        const sums = (edges) => edges.reduce((sum, edge) => sum + weights[edge], 0n);
        for (const [i, left] of shared.entries()) {
          const first = twoEdges(left);
          for (let j = i + 1; j < shared.length; j++) {
            const right = shared[j];
            const second = twoEdges(right);
            const outside = fourPerimeter - sums([...first, ...second]);
            if (outside <= 0n) continue;
            function include(third, perimeter) {
              // Three internally disjoint paths form a theta graph. Its outer
              // face uses two paths and encloses a node from the third path.
              const gain = min(outside, min(perimeter - sums([...first, ...third]),
                perimeter - sums([...second, ...third])));
              if (gain > 0n) candidates.push({ gain, edges: [...first, ...second, ...third] });
            }
            shared.slice(j + 1).forEach((node) => include(twoEdges(node), fourPerimeter));
            for (const [a, fromStart] of adjacent) {
              if (a === end || a === left || a === right) continue;
              for (const [b, toEnd] of edgeTo[end]) {
                if (b === start || b === left || b === right) continue;
                const middle = edgeTo[a].get(b);
                if (middle !== undefined && a !== b) include([fromStart, middle, toEnd], fivePerimeter);
              }
            }
          }
        }
      }
    }
    return candidates;
  }

  function disjointGain(candidates) {
    const used = new Set();
    let sum = 0n;
    candidates.sort((a, b) => a.gain === b.gain ? 0 : a.gain > b.gain ? -1 : 1);
    for (const { gain, edges } of candidates) {
      if (edges.some((edge) => used.has(edge))) continue;
      edges.forEach((edge) => used.add(edge));
      sum += gain;
    }
    return sum;
  }

  function lengthLowerBound(level) {
    const { nodes, obstacleGap } = g.clearances(level);
    const endpoints = level.controls.flatMap(({ kind, a, b }) => kind === 'rail' ? [...a, ...b] : []);
    const obstacles = level.obstacles.map(({ center, r }) => [center, r + obstacleGap]);
    const units = scaledDecimals([1, nodes, ...level.points.flat(), ...endpoints, ...obstacles.flat(2)]);
    const points = level.points.map((point) => point.map(units));
    const disks = obstacles.map(([center, radius]) => [center.map(units), units(radius)]);
    const spacing = units(nodes);
    const separation = (a, b) => floorSqrt(norm(vector(points[a], points[b])));
    const domains = points.map((point, i) => {
      const control = level.controls[level.ownership[i]];
      if (!control) return [point, point];
      return control.kind === 'rail' ? [control.a.map(units), control.b.map(units)] : null;
    });
    function domainDistance([a, b], [c, d]) {
      if (!constantClear('crossing', [a, b, c, d], 0n)) return 0n;
      const distances = [segmentDistanceSquared(a, c, d), segmentDistanceSquared(b, c, d),
        segmentDistanceSquared(c, a, b), segmentDistanceSquared(d, a, b)];
      return floorSqrt(distances.map(([numerator, denominator]) => numerator / denominator).reduce(min));
    }
    const neighbors = points.map(() => []);
    const weights = [];
    let total = 0n;
    for (const [edge, [a, b]] of level.edges.entries()) {
      const owner = level.ownership[a];
      const rotorChord = owner >= 0 && owner === level.ownership[b] && level.controls[owner].kind === 'rotor';
      const known = rotorChord ? separation(a, b) : domains[a] && domains[b] ? domainDistance(domains[a], domains[b]) : 0n;
      const weight = max(spacing, known);
      weights.push(weight);
      neighbors[a].push([b, weight, edge]);
      neighbors[b].push([a, weight, edge]);
      total += weight;
    }
    const fixed = points.map((_, i) => i).filter((i) => level.ownership[i] < 0);
    const paths = [];
    const detours = [];
    for (const [index, start] of fixed.entries()) {
      // Replacing a path's per-edge bounds by the distance of its fixed endpoints
      // is valid by the triangle inequality. The cheapest such path gives the best gain.
      const costs = points.map(() => null);
      const parents = points.map(() => null);
      const done = new Set();
      costs[start] = 0n;
      for (;;) {
        let node = -1;
        for (let i = 0; i < costs.length; i++) {
          if (costs[i] !== null && !done.has(i) && (node === -1 || costs[i] < costs[node])) node = i;
        }
        if (node < 0) break;
        done.add(node);
        for (const [other, weight, edge] of neighbors[node]) {
          const cost = costs[node] + weight;
          if (costs[other] === null || costs[other] > cost) {
            costs[other] = cost;
            parents[other] = [node, edge];
          }
        }
      }
      for (const end of fixed.slice(index + 1)) {
        if (costs[end] === null) continue;
        const gain = separation(start, end) - costs[end];
        const detour = disks.length ? obstacleDetour(points[start], points[end], disks) - costs[end] : gain;
        if (detour <= 0n) continue;
        const edges = [];
        for (let i = end; i !== start;) {
          const [parent, edge] = parents[i];
          edges.push(edge);
          i = parent;
        }
        if (gain > 0n) paths.push({ gain, edges });
        if (detour > gain) detours.push({ gain: detour, edges });
      }
    }
    const enclosed = enclosedNodeBounds(neighbors, weights, spacing);
    // Each added gain replaces a different set of per-edge terms. Keep the
    // original path packing as a fallback in case a new candidate overlaps it.
    total += max(disjointGain([...paths, ...detours, ...enclosed]), disjointGain(paths));
    return Number(total * 1000000n / units(1)) / 1e6;
  }

  function lengthUpperBound(level, positions) {
    const units = scaledDecimals([1, ...positions.flat()]);
    const points = positions.map((point) => point.map(units));
    const total = level.edges.reduce((sum, [a, b]) => sum + trackSolver.ceilSqrt(norm(vector(points[a], points[b]))), 0n);
    const scale = units(1);
    return Number((total * 1000000n + scale - 1n) / scale) / 1e6;
  }

  globalThis.JiexianSolverGeometry = { analyze, components, lengthLowerBound, lengthUpperBound };
})();
