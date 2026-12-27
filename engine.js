(function () {
  'use strict';

  const width = 900;
  const height = 540;
  const margin = 42;
  const radius = 14;
  const tau = Math.PI * 2;
  const eps = 1e-7;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const interpolate = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t);
  const turnDifference = (a, b) => ((b - a + Math.PI) % tau + tau) % tau - Math.PI;
  const polar = (center, r, angle) => [center[0] + r * Math.cos(angle), center[1] + r * Math.sin(angle)];
  const copy = (state) => state.map((value) => [...value]);
  const cycle = (n) => Array.from({ length: n }, (_, i) => [i, (i + 1) % n]);
  const free = (node, start) => ({ kind: 'free', members: [node], start });
  const mirror = (a, b, start) => ({ kind: 'mirror', members: [a, b], start });
  const rotor = (members, center, angle) => ({ kind: 'rotor', members, center, start: [angle] });
  const rail = (node, a, b, start) => ({ kind: 'rail', members: [node], a, b, start: [start] });
  const clearances = (level) => {
    const spacing = level.radius ?? radius;
    return { nodes: spacing * (33 / 14), nodeEdge: spacing * (16 / 14), spacing, obstacleGap: 4 };
  };
  const orientation = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const opposite = (a, b) => (a < 0 && b > 0) || (a > 0 && b < 0);
  const segmentsCross = (a, b, c, d) => opposite(orientation(a, b, c), orientation(a, b, d)) &&
    opposite(orientation(c, d, a), orientation(c, d, b));
  const distanceToSegment = (p, a, b) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSquared, 0, 1) : 0;
    return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
  };

  function cappedDistance(a, b, limit) {
    const dx = a[0] - b[0], dy = a[1] - b[1];
    return Math.abs(dx) >= limit || Math.abs(dy) >= limit ? limit : Math.hypot(dx, dy);
  }

  function segmentBounds(a, b) {
    return [Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  }

  function nearSegmentBounds(p, bounds, limit) {
    // Leave room for projection rounding at the clearance boundary.
    const padding = limit + eps;
    return !(p[0] < bounds[0] - padding || p[0] > bounds[1] + padding ||
      p[1] < bounds[2] - padding || p[1] > bounds[3] + padding);
  }

  function createLevel(data) {
    const ownership = data.points.map(() => -1);
    let pairCount = 0;
    let diskCount = 0;
    const controls = data.controls.map((control, i) => {
      control.members.forEach((node) => { ownership[node] = i; });
      const target = data.points[control.members[0]];
      if (control.kind === 'rotor') return { ...control, symbol: 'R' + (++diskCount), target: [0] };
      if (control.kind === 'rail') return { ...control, target: [trackPosition(target, control.a, control.b)] };
      if (control.kind === 'mirror') {
        const other = data.points[control.members[1]];
        return { ...control, symbol: String.fromCharCode(65 + pairCount++), sum: target.map((value, axis) => value + other[axis]), target };
      }
      return { ...control, target };
    });
    return { obstacles: [], ...data, controls, ownership, initial: controls.map(({ start }) => start), witness: controls.map(({ target }) => target) };
  }

  function trackPosition(point, a, b) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    return clamp(((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy), 0, 1);
  }

  function normalize(control, value) {
    if (control.kind === 'rotor') {
      const angle = value[0];
      return angle >= 0 && angle < tau ? [angle] : [((angle % tau) + tau) % tau];
    }
    if (control.kind === 'rail') return [clamp(value[0], 0, 1)];
    return value.map((coordinate, axis) => {
      const limit = axis === 0 ? width : height;
      const partner = control.sum?.[axis];
      if (partner === undefined) return clamp(coordinate, margin, limit - margin);
      return clamp(coordinate, Math.max(margin, partner - limit + margin), Math.min(limit - margin, partner - margin));
    });
  }

  function placeControl(level, control, value, result) {
    const [node, partner] = control.members;
    switch (control.kind) {
      case 'rotor': {
        const [cx, cy] = control.center;
        const cos = Math.cos(value[0]);
        const sin = Math.sin(value[0]);
        for (const member of control.members) {
          const x = level.points[member][0] - cx;
          const y = level.points[member][1] - cy;
          result[member] = [cx + x * cos - y * sin, cy + x * sin + y * cos];
        }
        break;
      }
      case 'mirror':
        result[partner] = control.sum.map((sum, axis) => sum - value[axis]);
        result[node] = value;
        break;
      case 'rail':
        result[node] = interpolate(control.a, control.b, value[0]);
        break;
      default:
        result[node] = value;
    }
  }

  function positions(level, state) {
    const result = [...level.points];
    level.controls.forEach((control, i) => placeControl(level, control, state[i], result));
    return result;
  }

  function dragValue(level, node, point, base, start) {
    const index = level.ownership[node];
    const control = level.controls[index];
    if (control.kind === 'rotor') {
      const [x, y] = control.center;
      return normalize(control, [base[0] + Math.atan2(point[1] - y, point[0] - x) - Math.atan2(start[1] - y, start[0] - x)]);
    }
    if (control.kind === 'rail') {
      const dx = control.b[0] - control.a[0];
      const dy = control.b[1] - control.a[1];
      return normalize(control, [base[0] + ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / (dx * dx + dy * dy)]);
    }
    const direction = control.members[0] === node ? 1 : -1;
    return normalize(control, base.map((coordinate, axis) => coordinate + direction * (point[axis] - start[axis])));
  }

  function evaluate(level, points, onConflict) {
    const badEdges = new Set();
    const badNodes = new Set();
    const badObstacles = new Set();
    const markEdge = (i) => {
      badEdges.add(i);
      level.edges[i].forEach((n) => badNodes.add(n));
    };
    const count = countConflicts(level, points, undefined, { badEdges, badNodes, badObstacles, markEdge, onConflict });
    return { count, badEdges, badNodes, badObstacles };
  }

  function hasConflict(level, points, changed) {
    return countConflicts(level, points, changed, undefined, true) !== 0;
  }

  // With a control index, count only constraints touching one of its members.
  // A pair with two moving sides still counts once, in the usual index order.
  function countConflicts(level, points, changed, report, firstOnly = false) {
    const { nodes: nodeSpacing, nodeEdge, spacing, obstacleGap } = clearances(level);
    const { edges, obstacles, ownership } = level;
    const members = changed === undefined ? null : level.controls[changed].members;
    let count = 0;
    for (let n = 0; n < (members ?? points).length; n++) {
      const i = members ? members[n] : n, p = points[i];
      for (let j = 0; j < (members ? points.length : i); j++) {
        if (members && j >= i && ownership[j] === changed) continue;
        if (cappedDistance(p, points[j], nodeSpacing) >= nodeSpacing) continue;
        if (firstOnly) return 1;
        report?.badNodes.add(i);
        report?.badNodes.add(j);
        report?.onConflict?.([i, j], 'nodes');
        count++;
      }
      for (let j = 0; j < obstacles.length; j++) {
        const { center, r } = obstacles[j];
        const limit = r + spacing + obstacleGap;
        if (cappedDistance(p, center, limit) >= limit) continue;
        if (firstOnly) return 1;
        report?.badNodes.add(i);
        report?.badObstacles.add(j);
        report?.onConflict?.([i], 'node-obstacle', j);
        count++;
      }
    }
    for (let edge = 0; edge < edges.length; edge++) {
      const [i, j] = edges[edge];
      const a = points[i];
      const b = points[j];
      const bounds = segmentBounds(a, b);
      const moving = !members || ownership[i] === changed || ownership[j] === changed;
      if (report && cappedDistance(a, b, nodeSpacing) < nodeSpacing) report.badEdges.add(edge);
      for (let n = 0; n < (moving ? points : members).length; n++) {
        const k = moving ? n : members[n], p = points[k];
        if (k === i || k === j || !nearSegmentBounds(p, bounds, nodeEdge) || distanceToSegment(p, a, b) >= nodeEdge) continue;
        if (firstOnly) return 1;
        report?.badNodes.add(k);
        report?.markEdge(edge);
        report?.onConflict?.([i, j, k], 'node-edge');
        count++;
      }
      if (!moving) continue;
      for (let k = 0; k < obstacles.length; k++) {
        const { center, r } = obstacles[k];
        const limit = r + obstacleGap;
        if (!nearSegmentBounds(center, bounds, limit) || distanceToSegment(center, a, b) >= limit) continue;
        if (firstOnly) return 1;
        report?.badObstacles.add(k);
        report?.markEdge(edge);
        report?.onConflict?.([i, j], 'edge-obstacle', k);
        count++;
      }
      // Collinear overlap involves a nonincident node on an edge, covered above.
      for (let other = 0; other < (members ? edges.length : edge); other++) {
        const [k, l] = edges[other];
        if (members && other >= edge && (ownership[k] === changed || ownership[l] === changed)) continue;
        if (i === k || i === l || j === k || j === l) continue;
        if (!segmentsCross(a, b, points[k], points[l])) continue;
        if (firstOnly) return 1;
        report?.markEdge(edge);
        report?.markEdge(other);
        report?.onConflict?.([i, j, k, l], 'crossing');
        count++;
      }
    }
    return count;
  }

  function mixValue(control, from, to, amount) {
    if (control.kind === 'rotor') return normalize(control, [from[0] + turnDifference(from[0], to[0]) * amount]);
    return interpolate(from, to, amount);
  }

  function moveDistance(control, a, b) {
    if (control.kind === 'rotor') return Math.abs(turnDifference(a[0], b[0])) * 94;
    if (control.kind === 'rail') return Math.abs(a[0] - b[0]) * distance(control.a, control.b);
    return distance(a, b);
  }

  const readableNodeGap = 60;
  const readableLineGap = 40;
  const readableHalfAngle = Math.sin(13 * Math.PI / 180);
  const offsetDirections = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

  function layoutPenalty(level, points, limit = Infinity) {
    let penalty = 0;
    let largest = 0;
    const addGap = (ratio) => {
      if (ratio >= 1) return;
      const cost = (1 - ratio) ** 2;
      penalty += cost;
      largest = Math.max(largest, cost);
    };
    for (let i = 0; i < points.length; i++) {
      for (let j = 0; j < i; j++) addGap(cappedDistance(points[i], points[j], readableNodeGap) / readableNodeGap);
    }
    // Both the sum and the worst gap can only increase as we scan the board.
    if (penalty + 3 * largest > limit) return Infinity;
    const directions = points.map(() => []);
    for (const [i, j] of level.edges) {
      const a = points[i];
      const b = points[j];
      const bounds = segmentBounds(a, b);
      for (let k = 0; k < points.length; k++) {
        const point = points[k];
        if (k !== i && k !== j && nearSegmentBounds(point, bounds, readableLineGap)) {
          addGap(distanceToSegment(point, a, b) / readableLineGap);
        }
      }
      if (penalty + 3 * largest > limit) return Infinity;
      const length = distance(a, b);
      if (!length) continue;
      const dx = (b[0] - a[0]) / length;
      const dy = (b[1] - a[1]) / length;
      directions[i].push(dx, dy);
      directions[j].push(-dx, -dy);
    }
    for (const rays of directions) {
      for (let i = 0; i < rays.length; i += 2) {
        const x = rays[i], y = rays[i + 1];
        for (let j = 0; j < i; j += 2) {
          const u = rays[j], v = rays[j + 1];
          if (Math.abs(x - u) >= 2 * readableHalfAngle || Math.abs(y - v) >= 2 * readableHalfAngle) continue;
          addGap(Math.hypot(x - u, y - v) / 2 / readableHalfAngle);
        }
      }
    }
    return penalty + 3 * largest;
  }

  function nearbyValues(control, value, step) {
    if (control.kind === 'rotor' || control.kind === 'rail') {
      const scale = control.kind === 'rotor' ? 94 : distance(control.a, control.b);
      return [-1, 1].map((sign) => normalize(control, [value[0] + sign * step / scale]));
    }
    return offsetDirections.map(([x, y]) => normalize(control, [value[0] + x * step, value[1] + y * step]));
  }

  function spreadLayout(level, goal, points, penalty) {
    let clear = !hasConflict(level, points);
    for (const step of [64, 32, 16, 8]) {
      for (const [i, control] of level.controls.entries()) {
        if (penalty <= eps) return { clear, penalty };
        let best = goal[i];
        for (const value of nearbyValues(control, best, step)) {
          placeControl(level, control, value, points);
          const cost = layoutPenalty(level, points, penalty - eps);
          if (cost >= penalty - eps || hasConflict(level, points, clear ? i : undefined)) continue;
          best = value;
          penalty = cost;
          clear = true;
        }
        goal[i] = best;
        placeControl(level, control, best, points);
      }
    }
    return { clear, penalty };
  }

  function keepPlayerPositions(level, state, goal, points, { clear, penalty }) {
    const maximumPenalty = penalty + eps;
    for (const [i, control] of level.controls.entries()) {
      const from = goal[i];
      if (moveDistance(control, from, state[i]) < eps) continue;
      for (const fraction of [1, .5, .25]) {
        const value = mixValue(control, from, state[i], fraction);
        placeControl(level, control, value, points);
        if (layoutPenalty(level, points, maximumPenalty) > maximumPenalty || hasConflict(level, points, clear ? i : undefined)) continue;
        goal[i] = value;
        clear = true;
        break;
      }
      placeControl(level, control, goal[i], points);
    }
  }

  function solve(level, state) {
    if (!level.witness) return [];
    const initial = positions(level, state);
    const conflicts = countConflicts(level, initial);
    const initialPenalty = conflicts ? Infinity : layoutPenalty(level, initial);
    if (initialPenalty <= eps) return [];
    let goal;
    if (level.preserveRepair && initialPenalty === Infinity) {
      goal = level.witness;
    } else {
      const witness = positions(level, level.witness);
      const witnessPenalty = layoutPenalty(level, witness);
      const keep = initialPenalty <= witnessPenalty;
      goal = copy(keep ? state : level.witness);
      // placeControl replaces point entries. Keep the original array for replay.
      const points = keep ? initial.slice() : witness;
      const spread = spreadLayout(level, goal, points, Math.min(initialPenalty, witnessPenalty));
      if (conflicts) keepPlayerPositions(level, state, goal, points, spread);
    }
    return planMoves(level, state, goal, initial, conflicts);
  }

  function totalLength(level, points) {
    return level.edges.reduce((sum, [a, b]) => sum + distance(points[a], points[b]), 0);
  }

  const challengeFactors = { easy: 1.30, medium: 1.15, hard: 1 };

  function lengthChallenge(level, rank, reference) {
    if ((rank !== 'off' && !Object.hasOwn(challengeFactors, rank)) ||
        !Array.isArray(reference) || reference.length !== level.controls.length ||
        !reference.every((value, i) => Array.isArray(value) && value.length === level.controls[i].start.length &&
          value.every(Number.isFinite))) return null;
    const goal = reference.map((value, i) => normalize(level.controls[i], value));
    const points = positions(level, goal);
    if (evaluate(level, points).count) return null;
    const length = totalLength(level, points);
    const targets = Object.fromEntries(Object.entries(challengeFactors).map(([tier, factor]) =>
      [tier, Math.ceil(length * factor * 100) / 100]));
    return { rank, reference: goal, targets };
  }

  function planTo(level, state, goal) {
    return planMoves(level, state, goal);
  }

  function planMoves(level, state, goal, points, total) {
    const pending = level.controls.map((_, i) => i)
      .filter((i) => state[i].some((coordinate, axis) => coordinate !== goal[i][axis]));
    if (!pending.length) return [];
    points ??= positions(level, state);
    total ??= countConflicts(level, points);
    const moves = [];
    while (pending.length) {
      let best;
      for (const i of pending) {
        const control = level.controls[i];
        const length = moveDistance(control, state[i], goal[i]);
        const unchanged = total ? total - countConflicts(level, points, i) : 0;
        placeControl(level, control, goal[i], points);
        const remaining = unchanged + countConflicts(level, points, i);
        placeControl(level, control, state[i], points);
        if (!best || remaining < best.remaining || (remaining === best.remaining && length < best.length)) {
          best = { index: i, value: goal[i], length, remaining };
        }
      }
      moves.push(best);
      total = best.remaining;
      placeControl(level, level.controls[best.index], best.value, points);
      pending.splice(pending.indexOf(best.index), 1);
    }
    return moves;
  }

  globalThis.Jiexian = { width, height, radius, margin, clamp, copy, distance, distanceToSegment,
    positions, placeControl, normalize, dragValue, evaluate, countConflicts, hasConflict, mixValue, moveDistance, solve, planTo, totalLength, lengthChallenge, createLevel, cycle, free, mirror, rotor, rail,
    trackPosition, interpolate, layoutPenalty, clearances, segmentsCross };
})();
