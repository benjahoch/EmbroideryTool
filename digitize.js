globalThis.Digitizer = (() => {
  'use strict';

  function distance(a, b) {
    return 2 * (a[0] - b[0]) ** 2 + 4 * (a[1] - b[1]) ** 2 + 3 * (a[2] - b[2]) ** 2;
  }

  function neighbors(index, width, height, visit) {
    if (index % width > 0) visit(index - 1);
    if (index % width < width - 1) visit(index + 1);
    if (index >= width) visit(index - width);
    if (index < width * (height - 1)) visit(index + width);
  }

  function extractPixels({ data, width, height }, removeWhite) {
    const occupied = new Uint8Array(width * height);
    for (let i = 0; i < occupied.length; i++) occupied[i] = data[4 * i + 3] >= 128;
    if (!removeWhite) return occupied;

    const queue = [];
    function visit(i) {
      const at = i * 4;
      const min = Math.min(data[at], data[at + 1], data[at + 2]);
      const max = Math.max(data[at], data[at + 1], data[at + 2]);
      if (occupied[i] === 2 || (occupied[i] && (min < 232 || max - min > 18))) return;
      occupied[i] = 2;
      queue.push(i);
    }
    for (let x = 0; x < width; x++) { visit(x); visit(x + (height - 1) * width); }
    for (let y = 0; y < height; y++) { visit(y * width); visit((y + 1) * width - 1); }
    for (let i = 0; i < queue.length; i++) neighbors(queue[i], width, height, visit);
    for (const i of queue) occupied[i] = 0;
    return occupied;
  }

  function quantize(data, occupied, maxColors) {
    const keys = new Int32Array(occupied.length).fill(-1);
    const bins = new Map();
    for (let i = 0; i < occupied.length; i++) {
      if (!occupied[i]) continue;
      const r = data[4 * i], g = data[4 * i + 1], b = data[4 * i + 2];
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      keys[i] = key;
      if (!bins.has(key)) bins.set(key, { key, count: 0, sum: [0, 0, 0] });
      const bin = bins.get(key);
      bin.count++; bin.sum[0] += r; bin.sum[1] += g; bin.sum[2] += b;
    }
    if (!bins.size) throw new Error('There is no visible artwork. Try keeping the light background or use a different image.');

    function box(points) {
      const low = [255, 255, 255], high = [0, 0, 0], sum = [0, 0, 0];
      let count = 0;
      for (const point of points) {
        count += point.count;
        for (let k = 0; k < 3; k++) {
          sum[k] += point.sum[k];
          low[k] = Math.min(low[k], point.rgb[k]); high[k] = Math.max(high[k], point.rgb[k]);
        }
      }
      const ranges = high.map((v, k) => (v - low[k]) * [1, 1.4, 1.2][k]);
      const channel = ranges.indexOf(Math.max(...ranges));
      const score = points.length > 1 && ranges[channel] > 18 ? ranges[channel] * Math.sqrt(count) : 0;
      return { points, count, channel, score, rgb: sum.map(value => Math.round(value / count)) };
    }

    const points = Array.from(bins.values(), point => ({ ...point, rgb: point.sum.map(value => value / point.count) }));
    const boxes = [box(points)];
    while (boxes.length < maxColors) {
      boxes.sort((a, b) => b.score - a.score);
      const { points, channel, count, score } = boxes[0];
      if (!score) break;
      points.sort((a, b) => a.rgb[channel] - b.rgb[channel]);
      let split = 0, weight = 0;
      while (split + 1 < points.length && weight < count / 2) weight += points[split++].count;
      boxes.splice(0, 1, box(points.slice(0, split)), box(points.slice(split)));
    }

    boxes.sort((a, b) => b.count - a.count);
    const colors = [];
    for (const { rgb } of boxes) {
      if (colors.every(color => distance(color, rgb) >= 900)) colors.push(rgb);
    }
    const assignments = new Int16Array(32768);
    const sums = colors.map(() => [0, 0, 0, 0]);
    // Refine the median-cut seeds against the actual pixel frequencies.
    for (let pass = 0; pass < 3; pass++) {
      sums.forEach(sum => sum.fill(0));
      for (const { rgb, key, count, sum } of points) {
        let best = 0, bestDistance = Infinity;
        colors.forEach((color, index) => {
          const delta = distance(rgb, color);
          if (delta < bestDistance) { bestDistance = delta; best = index; }
        });
        assignments[key] = best;
        sums[best][0] += sum[0]; sums[best][1] += sum[1]; sums[best][2] += sum[2]; sums[best][3] += count;
      }
      sums.forEach(([r, g, b, count], i) => {
        if (count) colors[i] = [r, g, b].map(value => Math.round(value / count));
      });
    }
    return { colors, labels: Int16Array.from(keys, key => key < 0 ? -1 : assignments[key]) };
  }

  function cleanSpecks(labels, width, height, area, colorCount) {
    const visited = new Uint8Array(labels.length);
    const boundary = new Uint32Array(colorCount + 1);
    const queue = new Int32Array(labels.length);
    for (let start = 0; start < labels.length; start++) {
      const color = labels[start];
      if (visited[start] || color < 0) continue;
      boundary.fill(0);
      let length = 1;
      queue[0] = start; visited[start] = 1;
      function visit(i) {
        if (labels[i] !== color) boundary[labels[i] + 1]++;
        else if (!visited[i]) { visited[i] = 1; queue[length++] = i; }
      }
      for (let i = 0; i < length; i++) neighbors(queue[i], width, height, visit);
      if (length >= area) continue;
      const best = boundary.indexOf(Math.max(...boundary));
      for (let i = 0; i < length; i++) labels[queue[i]] = best - 1;
    }
  }

  function getBounds(mask, width, height) {
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!mask[y * width + x]) continue;
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      }
    }
    return { x0, y0, x1, y1 };
  }

  function makeInterior(labels, width, height, inset) {
    const distances = new Uint16Array(labels.length);
    // Two passes compute Manhattan distance to the nearest color boundary.
    for (let i = 0; i < labels.length; i++) {
      const c = labels[i];
      if (c < 0) continue;
      const left = i % width && labels[i - 1] === c ? distances[i - 1] : 0;
      const above = i >= width && labels[i - width] === c ? distances[i - width] : 0;
      distances[i] = Math.min(left, above) + 1;
    }
    for (let i = labels.length - 1; i >= 0; i--) {
      const c = labels[i];
      if (c < 0) continue;
      const right = i % width < width - 1 && labels[i + 1] === c ? distances[i + 1] : 0;
      const below = i < width * (height - 1) && labels[i + width] === c ? distances[i + width] : 0;
      distances[i] = Math.min(distances[i], right + 1, below + 1);
    }
    return Int16Array.from(labels, (color, i) => distances[i] > inset ? color : -1);
  }

  function makePaths(labels, width, height, color, pixelsPerMm, spacing, vertical) {
    const across = vertical ? height : width, down = vertical ? width : height;
    const get = vertical ? (x, y) => labels[x * width + y] : (x, y) => labels[y * width + x];
    const paths = [];
    const step = Math.max(1, spacing * pixelsPerMm);
    let previous = [];

    function clearBetween(x0, y0, x1, y1) {
      const steps = 2 * Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
      for (let i = 0; i <= steps; i++) {
        const x = Math.round(x0 + (x1 - x0) * i / steps);
        const y = Math.round(y0 + (y1 - y0) * i / steps);
        if (get(x, y) !== color) return false;
      }
      return true;
    }

    for (let row = 0; Math.round(row * step) < down; row++) {
      const y = Math.round(row * step);
      const runs = [];
      let start = -1, prevIndex = 0;
      for (let x = 0; x <= across; x++) {
        if (x < across && get(x, y) === color) {
          if (start === -1) start = x;
          continue;
        }
        if (start === -1) continue;
        const a = start, b = x - 1;
        start = -1;
        if (b - a < Math.max(1, pixelsPerMm * (vertical ? 0.8 : 0.35))) continue;
        while (prevIndex < previous.length && previous[prevIndex].b < a) prevIndex++;
        let match = null, waypoint = null, bestCost = Infinity;
        for (let i = prevIndex; i < previous.length && previous[i].a <= b; i++) {
          const candidate = previous[i];
          if (candidate.used) continue;
          const from = candidate.reverse ? candidate.a : candidate.b;
          const to = candidate.reverse ? a : b;
          const direct = Math.abs(from - to);
          if (direct >= bestCost || direct > pixelsPerMm * 3) continue;
          if (clearBetween(from, candidate.y, to, y)) {
            bestCost = direct; match = candidate; waypoint = null;
            continue;
          }

          // A short inset turn follows a curved edge when a straight turn leaves the mask.
          const low = Math.max(a, candidate.a), high = Math.min(b, candidate.b);
          const midY = (candidate.y + y) / 2;
          for (let inset = 1; inset <= Math.ceil(pixelsPerMm * 1.3) && inset <= high - low; inset++) {
            const x = candidate.reverse ? low + inset : high - inset;
            const cost = Math.abs(from - x) + Math.abs(to - x);
            if (cost >= bestCost || cost > pixelsPerMm * 3) break;
            if (!clearBetween(from, candidate.y, x, midY) || !clearBetween(x, midY, to, y)) continue;
            bestCost = cost; match = candidate; waypoint = [x, midY];
            break;
          }
        }
        const run = { a, b, y, waypoint, reverse: match ? !match.reverse : false, path: match?.path ?? [], used: false };
        if (match) match.used = true;
        else paths.push(run.path);
        run.path.push(run);
        runs.push(run);
      }
      previous = runs;
    }
    return paths;
  }

  function convert(image, settings) {
    const { width, height, data } = image;
    const occupied = extractPixels(image, settings.removeWhite);
    const extent = getBounds(occupied, width, height);
    const longerSide = Math.max(extent.x1 - extent.x0 + 1, extent.y1 - extent.y0 + 1);
    const pixelsPerMm = longerSide / settings.size;
    const { labels, colors } = quantize(data, occupied, settings.colors);
    cleanSpecks(labels, width, height, Math.max(2, Math.round(0.20 * pixelsPerMm ** 2)), colors.length);
    const interior = settings.underlay ? makeInterior(labels, width, height, Math.ceil(0.5 * pixelsPerMm)) : null;
    const toUnits = 10 / pixelsPerMm;
    const originX = (extent.x0 + extent.x1) / 2, originY = (extent.y0 + extent.y1) / 2;
    const maxStitch = settings.length * 10;
    const commands = [], threads = [];
    let stitchCount = 0, pathCount = 0, last = null;

    function addStitch(x, y, color, anchor = false) {
      x = Math.round(x); y = Math.round(y);
      if (!anchor && x === last.x && y === last.y) return;
      if (++stitchCount > 125000) throw new Error('This design exceeds 125,000 stitches. Try a smaller size, wider row spacing, or simpler artwork.');
      last = { kind: 'stitch', x, y, color };
      commands.push(last);
    }

    function sewTo(x, y, color, stagger = 0) {
      const { x: x0, y: y0 } = last;
      const distance = Math.hypot(x - x0, y - y0);
      // Allow for rounding both axes to tenths of a millimeter.
      const limit = maxStitch - 1.5;
      const step = stagger && distance > limit ? limit * stagger : limit;
      for (let d = step; d < distance - 4; d += limit) {
        addStitch(x0 + (x - x0) * d / distance, y0 + (y - y0) * d / distance, color);
      }
      if (Math.hypot(x - last.x, y - last.y) > limit) addStitch((x + last.x) / 2, (y + last.y) / 2, color);
      addStitch(x, y, color);
    }

    function sewPaths(paths, vertical, color) {
      for (const path of paths) {
        const rows = [];
        const point = (x, y) => vertical ? [(y - originX) * toUnits, (x - originY) * toUnits] :
          [(x - originX) * toUnits, (y - originY) * toUnits];
        for (const { a, b, y, reverse, waypoint } of path) {
          rows.push({ start: point(reverse ? b : a, y), end: point(reverse ? a : b, y),
            turn: waypoint && point(...waypoint) });
        }

        if (++pathCount > 8500) throw new Error('This design has too many disconnected paths. Use fewer colors or simplify the image.');
        const [x, y] = rows[0].start.map(Math.round);
        commands.push({ kind: last ? 'trim' : 'jump', x, y, color });
        addStitch(x, y, color, true);

        function tack(a, b) {
          const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (length < 11) return;
          const scale = Math.min(0.45, 8 / length);
          sewTo(a[0] + (b[0] - a[0]) * scale, a[1] + (b[1] - a[1]) * scale, color);
          sewTo(...a, color);
        }
        tack(rows[0].start, rows[0].end);
        rows.forEach(({ start, end, turn }, i) => {
          if (turn) sewTo(...turn, color);
          if (i) sewTo(...start, color);
          sewTo(...end, color, [1, 0.65, 0.35][i % 3]);
        });
        tack(rows.at(-1).end, rows.at(-1).start);
      }
    }

    const counts = new Uint32Array(colors.length);
    for (const color of labels) if (color >= 0) counts[color]++;
    const order = [...counts.keys()].sort((a, b) => counts[b] - counts[a]);
    for (const index of order) {
      if (!counts[index]) continue;
      const fill = makePaths(labels, width, height, index, pixelsPerMm, settings.spacing, false);
      if (!fill.length) continue;
      const color = threads.length;
      if (last) commands.push({ kind: 'color', x: last.x, y: last.y, color });
      threads.push(colors[index]);
      if (interior) sewPaths(makePaths(interior, width, height, index, pixelsPerMm, Math.max(1.5, settings.spacing * 3), true), true, color);
      sewPaths(fill, false, color);
    }
    if (!stitchCount) throw new Error('No areas are wide enough to stitch. Increase the design size or choose bolder artwork.');
    return { commands, threads, bounds: Pes.measure(commands), version: '6' };
  }

  return { convert };
})();
