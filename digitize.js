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

    const edges = [
      Array.from({ length: width }, (_, x) => x),
      Array.from({ length: width }, (_, x) => x + (height - 1) * width),
      Array.from({ length: height }, (_, y) => y * width),
      Array.from({ length: height }, (_, y) => (y + 1) * width - 1)
    ];
    // An alpha border already distinguishes light artwork from the backdrop.
    const border = edges.flat();
    if (border.filter(i => !occupied[i]).length >= border.length * 0.01) return occupied;

    function lightTone(i) {
      const at = i * 4;
      const r = data[at], g = data[at + 1], b = data[at + 2];
      return Math.min(r, g, b) >= 225 && Math.max(r, g, b) - Math.min(r, g, b) <= 10 ? g : -1;
    }

    const tones = new Uint32Array(256);
    for (const i of border) {
      const tone = lightTone(i);
      if (occupied[i] && tone >= 0) tones[tone]++;
    }
    const dominant = tones.indexOf(Math.max(...tones));
    if (tones[dominant] < border.length * 0.12) return occupied;
    const alternate = tones.reduce((best, count, tone) =>
      Math.abs(tone - dominant) >= 10 && count > tones[best] ? tone : best, 0);

    function checkerSpacing(edge) {
      let last = -1;
      const transitions = [];
      edge.forEach((i, position) => {
        const tone = lightTone(i);
        if (Math.abs(tone - dominant) > 3 && Math.abs(tone - alternate) > 3) return;
        const current = Math.abs(tone - dominant) <= 3 ? dominant : alternate;
        if (last >= 0 && current !== last) transitions.push(position);
        last = current;
      });
      for (let i = 3; i < transitions.length; i++) {
        const widths = [0, 1, 2].map(j => transitions[i - j] - transitions[i - j - 1]);
        if (Math.min(...widths) >= 3 && Math.max(...widths) <= Math.min(...widths) * 1.5) {
          return widths.reduce((sum, value) => sum + value, 0) / widths.length;
        }
      }
      return 0;
    }

    // A baked-in checkerboard repeats along both axes with the same tile size.
    let checker = false;
    if (tones[alternate] >= border.length * 0.12) {
      const horizontal = checkerSpacing(edges[0]) || checkerSpacing(edges[1]);
      const vertical = checkerSpacing(edges[2]) || checkerSpacing(edges[3]);
      checker = Math.min(horizontal, vertical) > 0 && Math.max(horizontal, vertical) <= Math.min(horizontal, vertical) * 1.5;
    }
    const low = checker ? Math.min(dominant, alternate) - 3 : dominant - 7;
    const high = checker ? Math.max(dominant, alternate) + 3 : dominant + 7;
    const queue = [];
    function visit(i) {
      if (occupied[i] === 2) return;
      const tone = lightTone(i);
      if (occupied[i] && (tone < low || tone > high)) return;
      occupied[i] = 2;
      queue.push(i);
    }
    for (const i of border) visit(i);
    for (let i = 0; i < queue.length; i++) neighbors(queue[i], width, height, visit);
    for (const i of queue) occupied[i] = 0;
    return occupied;
  }

  function quantize({ data, width, height }, occupied, maxColors) {
    const keys = new Int32Array(occupied.length).fill(-1);
    const bins = new Map();
    for (let i = 0; i < occupied.length; i++) {
      if (!occupied[i]) continue;
      const r = data[4 * i], g = data[4 * i + 1], b = data[4 * i + 2];
      keys[i] = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    }
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (key < 0) continue;
      if (!bins.has(key)) bins.set(key, { key, count: 0, sum: [0, 0, 0] });
      const bin = bins.get(key);
      // Give flat areas more influence than blended edge pixels.
      const flat = i % width > 0 && i % width < width - 1 && i >= width && i < width * (height - 1) &&
        keys[i - 1] === key && keys[i + 1] === key && keys[i - width] === key && keys[i + width] === key;
      const weight = flat ? 8 : 1;
      bin.count += weight;
      for (let k = 0; k < 3; k++) bin.sum[k] += data[4 * i + k] * weight;
    }
    if (!bins.size) throw new Error('There is no visible artwork. Try keeping the light background or use a different image.');

    function box(points) {
      const sum = [0, 0, 0];
      let count = 0;
      for (const point of points) {
        count += point.count;
        for (let k = 0; k < 3; k++) sum[k] += point.sum[k];
      }
      let score = 0, split = 0, sorted = points;
      // Pick the split that reduces color error most, even if one shade covers most of the image.
      for (let channel = 0; channel < 3; channel++) {
        const ordered = [...points].sort((a, b) => a.rgb[channel] - b.rgb[channel]);
        const left = [0, 0, 0];
        let leftCount = 0;
        for (let i = 0; i + 1 < ordered.length; i++) {
          const point = ordered[i];
          leftCount += point.count;
          for (let k = 0; k < 3; k++) left[k] += point.sum[k];
          if (point.rgb[channel] === ordered[i + 1].rgb[channel]) continue;
          const rightCount = count - leftCount;
          const r = left[0] / leftCount - (sum[0] - left[0]) / rightCount;
          const g = left[1] / leftCount - (sum[1] - left[1]) / rightCount;
          const b = left[2] / leftCount - (sum[2] - left[2]) / rightCount;
          const separation = 2 * r * r + 4 * g * g + 3 * b * b;
          const improvement = separation * leftCount * rightCount / count;
          if (separation >= 225 && improvement > score) {
            score = improvement; split = i + 1; sorted = ordered;
          }
        }
      }
      return { sorted, count, split, score, rgb: sum.map(value => Math.round(value / count)) };
    }

    const points = Array.from(bins.values(), point => ({ ...point, rgb: point.sum.map(value => value / point.count) }));
    const boxes = [box(points)];
    while (boxes.length < maxColors) {
      boxes.sort((a, b) => b.score - a.score);
      const { sorted, split, score } = boxes[0];
      if (!score) break;
      boxes.splice(0, 1, box(sorted.slice(0, split)), box(sorted.slice(split)));
    }

    boxes.sort((a, b) => b.count - a.count);
    const colors = boxes.map(box => box.rgb);
    const assignments = new Int16Array(32768);
    const sums = colors.map(() => [0, 0, 0, 0]);
    // Refine the palette, then assign pixels against the final thread colors.
    for (let pass = 0; pass <= 3; pass++) {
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
      if (pass < 3) sums.forEach(([r, g, b, count], i) => {
        if (count) colors[i] = [r, g, b].map(value => Math.round(value / count));
      });
    }
    return { colors, labels: Int16Array.from(keys, key => key < 0 ? -1 : assignments[key]) };
  }

  function visitRegions(labels, width, height, process) {
    const visited = new Uint8Array(labels.length);
    const queue = new Int32Array(labels.length);
    for (let start = 0; start < labels.length; start++) {
      const color = labels[start];
      if (visited[start] || color < 0) continue;
      let length = 1;
      queue[0] = start; visited[start] = 1;
      function visit(i) {
        if (labels[i] === color && !visited[i]) { visited[i] = 1; queue[length++] = i; }
      }
      for (let i = 0; i < length; i++) neighbors(queue[i], width, height, visit);
      process(color, queue.subarray(0, length));
    }
  }

  function cleanSpecks(labels, width, height, area, colorCount) {
    const boundary = new Uint32Array(colorCount + 1);
    visitRegions(labels, width, height, (color, region) => {
      if (region.length >= area) return;
      boundary.fill(0);
      for (const pixel of region) neighbors(pixel, width, height, i => {
        if (labels[i] !== color) boundary[labels[i] + 1]++;
      });
      const best = boundary.indexOf(Math.max(...boundary));
      for (const pixel of region) labels[pixel] = best - 1;
    });
  }

  function splitDetails(labels, width, height, pixelsPerMm, colorCount) {
    const fills = labels.slice();
    const details = Array.from({ length: colorCount }, () => []);
    const member = new Uint8Array(labels.length);
    const minFillArea = pixelsPerMm ** 2; // 1 mm² at the requested design size.
    const directions = [[1, 0], [0, 1], [1, 1], [1, -1]];
    const has = (x, y) => x >= 0 && x < width && y >= 0 && y < height && member[y * width + x];
    visitRegions(labels, width, height, (color, region) => {
      if (region.length >= minFillArea) return;
      for (const pixel of region) {
        fills[pixel] = -1;
        member[pixel] = 1;
      }
      // A single running line keeps a small accent without back-and-forth fill.
      let line = null, longest = Math.max(1, pixelsPerMm * 0.35) ** 2;
      for (const pixel of region) {
        const x = pixel % width, y = Math.floor(pixel / width);
        for (const [dx, dy] of directions) {
          if (has(x - dx, y - dy)) continue;
          let endX = x, endY = y;
          while (has(endX + dx, endY + dy)) { endX += dx; endY += dy; }
          const length = (endX - x) ** 2 + (endY - y) ** 2;
          if (length < longest) continue;
          longest = length;
          line = { start: [x, y], end: [endX, endY] };
        }
      }
      if (line) details[color].push(line);
      for (const pixel of region) member[pixel] = 0;
    });
    return { fills, details };
  }

  function overlapFill(fills, labels, width, height, color, rank, overlap) {
    if (!overlap) return fills;
    const mask = fills.slice();
    const queue = new Int32Array(labels.length);
    let head = 0, tail = 0;
    for (let i = 0; i < mask.length; i++) if (mask[i] === color) queue[tail++] = i;
    function extend(i) {
      // The later color will cover the overlap. Stop at the artwork's outline and holes.
      if (mask[i] === color || labels[i] < 0 || rank[labels[i]] <= rank[color]) return;
      mask[i] = color;
      queue[tail++] = i;
    }
    for (let depth = 0; depth < overlap && head < tail; depth++) {
      const end = tail;
      while (head < end) neighbors(queue[head++], width, height, extend);
    }
    return mask;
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

  function clearBetween(get, color, x0, y0, x1, y1) {
    const steps = Math.max(1, Math.ceil(2 * Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(x0 + (x1 - x0) * i / steps);
      const y = Math.round(y0 + (y1 - y0) * i / steps);
      if (get(x, y) !== color) return false;
    }
    return true;
  }

  function findConnector(clear, x0, y0, x1, y1, limit) {
    const dx = x1 - x0, dy = y1 - y0;
    const length = Math.hypot(dx, dy);
    if (length >= limit) return null;
    if (clear(x0, y0, x1, y1)) return { length };
    if (length === 0) return null;
    // Try a small bend around a concave edge while staying inside the region.
    for (const offset of [5, -5, 10, -10, 15, -15]) {
      const bentLength = Math.hypot(length, 2 * offset);
      if (bentLength >= limit) break;
      const x = (x0 + x1) / 2 - dy * offset / length;
      const y = (y0 + y1) / 2 + dx * offset / length;
      if (clear(x0, y0, x, y) && clear(x, y, x1, y1)) return { length: bentLength, waypoint: [x, y] };
    }
    return null;
  }

  function makePaths(labels, width, height, color, pixelsPerMm, spacing, vertical) {
    const across = vertical ? height : width, down = vertical ? width : height;
    const get = vertical ? (x, y) => labels[x * width + y] : (x, y) => labels[y * width + x];
    const paths = [];
    // Sample the mask at pixel centers, but place the rows at their physical spacing.
    const step = spacing > 0 ? spacing * pixelsPerMm : 1;
    const turnLimit = pixelsPerMm * 5;
    let previous = [];

    for (let row = 0; Math.round(row * step) < down; row++) {
      const y = row * step;
      const sampleY = Math.round(y);
      const runs = [];
      let start = -1, prevIndex = 0;
      for (let x = 0; x <= across; x++) {
        if (x < across && get(x, sampleY) === color) {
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
          if (direct >= bestCost || direct > turnLimit) continue;
          if (clearBetween(get, color, from, candidate.y, to, y)) {
            bestCost = direct; match = candidate; waypoint = null;
            continue;
          }

          // A short inset turn follows a curved edge when a straight turn leaves the mask.
          const low = Math.max(a, candidate.a), high = Math.min(b, candidate.b);
          const midY = (candidate.y + y) / 2;
          for (let inset = 1; inset <= Math.ceil(pixelsPerMm * 1.3) && inset <= high - low; inset++) {
            const x = candidate.reverse ? low + inset : high - inset;
            const cost = Math.abs(from - x) + Math.abs(to - x);
            if (cost >= bestCost || cost > turnLimit) break;
            if (!clearBetween(get, color, from, candidate.y, x, midY) || !clearBetween(get, color, x, midY, to, y)) continue;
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

  function shortenJumps(runs, startPosition) {
    const jump = (from, to) => Math.sqrt((from.x - to.x) ** 2 + (from.y - to.y) ** 2);
    let longest = 0;
    for (let i = 0; i < runs.length; i++) {
      longest = Math.max(longest, jump(runs[i - 1]?.end ?? startPosition, runs[i].start));
    }

    // Reversing a span and each run in it changes only the two jumps at its ends.
    // Keep stitched connections intact and preserve the order of the underlay, fill and colors.
    for (let pass = 0; pass < 6; pass++) {
      let changed = false;
      for (let start = 0; start < runs.length;) {
        if (runs[start].fixed) { start++; continue; }
        let end = start + 1;
        while (runs[end]?.layer === runs[start].layer && !runs[end].fixed) end++;
        // Limit the search on artwork with thousands of separate runs.
        const span = Math.max(32, Math.floor(60000 / (end - start)));
        for (let i = start; i < end; i++) {
          const from = runs[i - 1]?.end ?? startPosition;
          const first = runs[i];
          const entry = jump(from, first.start);
          const limit = Math.min(end, i + span);
          let best = -1, saved = 0.001;
          for (let j = i; j < limit; j++) {
            const last = runs[j], to = runs[j + 1]?.start;
            const exit = to ? jump(last.end, to) : 0;
            const newEntry = jump(from, last.end);
            const newExit = to ? jump(first.start, to) : 0;
            const improvement = entry + exit - newEntry - newExit;
            if (improvement <= saved || Math.max(newEntry, newExit) > longest) continue;
            best = j; saved = improvement;
          }
          if (best === -1) continue;
          for (let left = i, right = best; left < right; left++, right--) {
            [runs[left], runs[right]] = [runs[right], runs[left]];
          }
          for (let j = i; j <= best; j++) {
            const run = runs[j];
            [run.start, run.end] = [run.end, run.start];
            run.reversed = !run.reversed;
          }
          changed = true;
        }
        start = end;
      }
      if (!changed) break;
    }
  }

  function convert(image, settings) {
    const { width, height } = image;
    const occupied = extractPixels(image, settings.removeWhite);
    const extent = getBounds(occupied, width, height);
    const longerSide = Math.max(extent.x1 - extent.x0 + 1, extent.y1 - extent.y0 + 1);
    const pixelsPerMm = longerSide / settings.size;
    const { labels, colors } = quantize(image, occupied, settings.colors);
    cleanSpecks(labels, width, height, Math.max(2, Math.round(0.20 * pixelsPerMm ** 2)), colors.length);
    const { fills, details } = splitDetails(labels, width, height, pixelsPerMm, colors.length);
    const interior = settings.underlay ? makeInterior(fills, width, height, Math.ceil(0.5 * pixelsPerMm)) : null;
    if (interior) visitRegions(interior, width, height, (_, region) => {
      if (region.length < pixelsPerMm ** 2) for (const pixel of region) interior[pixel] = -1;
    });
    const overlap = Math.round((settings.overlap ?? 0.3) * pixelsPerMm);
    const toUnits = 10 / pixelsPerMm;
    const originX = (extent.x0 + extent.x1) / 2, originY = (extent.y0 + extent.y1) / 2;
    const maxStitch = settings.length * 10;
    const runs = [], threads = [];
    // PES travel starts at the top-left of the stitched bounds.
    const startPosition = { x: Infinity, y: Infinity };
    let stitchCount = 0, pathCount = 0, layer = 0, last = null, lastRow = null, run = null;

    function addStitch(x, y, color, anchor = false) {
      x = Math.round(x); y = Math.round(y);
      if (!anchor && x === last.x && y === last.y) return;
      if (++stitchCount > 125000) throw new Error('This design exceeds 125,000 stitches. Try a smaller size, wider row spacing, or simpler artwork.');
      last = { kind: 'stitch', x, y, color };
      run.stitches.push(last);
      startPosition.x = Math.min(startPosition.x, x);
      startPosition.y = Math.min(startPosition.y, y);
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

    function tack(a, b, color) {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 11) return;
      const scale = Math.min(0.45, 8 / length);
      sewTo(a[0] + (b[0] - a[0]) * scale, a[1] + (b[1] - a[1]) * scale, color);
      sewTo(...a, color);
    }

    const point = (x, y) => [(x - originX) * toUnits, (y - originY) * toUnits];

    function fillPaths(mask, index, spacing, vertical) {
      const at = vertical ? (x, y) => point(y, x) : point;
      return makePaths(mask, width, height, index, pixelsPerMm, spacing, vertical).map(path =>
        path.map(({ a, b, y, reverse, waypoint }) => ({
          start: at(reverse ? b : a, y), end: at(reverse ? a : b, y), turn: waypoint && at(...waypoint)
        }))
      );
    }

    function sewPaths(pending, color, mask, index) {
      layer++;
      pathCount += pending.length;
      if (pathCount > 8500) throw new Error('This design has too many disconnected paths. Use fewer colors or simplify the image.');
      const get = (x, y) => x >= 0 && x < width && y >= 0 && y < height ? mask[y * width + x] : -1;
      const clear = (x0, y0, x1, y1) => clearBetween(get, index,
        x0 / toUnits + originX, y0 / toUnits + originY, x1 / toUnits + originX, y1 / toUnits + originY);
      const maxConnector = 60; // 6 mm in machine coordinates.

      while (pending.length) {
        let next = 0, reverse = false, connector = null, bestJump = Infinity;
        if (last) {
          const [fromX, fromY] = lastRow?.end ?? [last.x, last.y];
          // Test both ends. Prefer a sewn connection and otherwise take the shortest jump.
          for (let i = 0; i < pending.length; i++) {
            const rows = pending[i];
            for (let end = 0; end < 2; end++) {
              const row = end ? rows.at(-1) : rows[0];
              const [x, y] = end ? row.end : row.start;
              const jump = (x - fromX) ** 2 + (y - fromY) ** 2;
              const limit = connector?.length ?? maxConnector;
              const route = lastRow && !lastRow.detail && !row.detail && jump < limit ** 2 ?
                findConnector(clear, fromX, fromY, x, y, limit) : null;
              if (!route && (connector || jump >= bestJump)) continue;
              next = i; reverse = !!end; connector = route; bestJump = jump;
            }
          }
        }
        let [rows] = pending.splice(next, 1);
        if (reverse) {
          rows = rows.map(({ start, end, detail }, i) => ({ start: end, end: start, detail, turn: rows[i + 1]?.turn })).reverse();
        }

        if (!connector) {
          if (lastRow) tack(lastRow.end, lastRow.start, color);
          const [x, y] = rows[0].start.map(Math.round);
          run = { layer, stitches: [], fixed: false, reversed: false };
          runs.push(run);
          addStitch(x, y, color, true);
          tack(rows[0].start, rows[0].end, color);
        } else {
          // A run sewn continuously from underlay into fill has to stay at their boundary.
          if (run.layer !== layer) run.fixed = true;
          if (connector.waypoint) sewTo(...connector.waypoint, color);
          sewTo(...rows[0].start, color);
        }
        rows.forEach(({ start, end, turn }, i) => {
          if (turn) sewTo(...turn, color);
          if (i) sewTo(...start, color);
          sewTo(...end, color, [1, 0.65, 0.35][i % 3]);
        });
        lastRow = rows.at(-1);
      }
    }

    const counts = new Uint32Array(colors.length);
    for (const color of labels) if (color >= 0) counts[color]++;
    const order = [...counts.keys()].sort((a, b) => counts[b] - counts[a]);
    const rank = new Uint8Array(order.length);
    order.forEach((color, i) => { rank[color] = i; });
    for (const index of order) {
      if (!counts[index]) continue;
      const mask = overlapFill(fills, labels, width, height, index, rank, overlap);
      const fill = fillPaths(mask, index, settings.spacing, false);
      const small = details[index].map(({ start, end }) => [{
        start: point(...start).map(Math.round), end: point(...end).map(Math.round), detail: true
      }]);
      if (!fill.length && !small.length) continue;
      const color = threads.length;
      threads.push(colors[index]);
      if (interior && fill.length) {
        const underlay = fillPaths(interior, index, Math.max(0.9, settings.spacing * 3), true);
        sewPaths(underlay, color, interior, index);
      }
      sewPaths(fill.concat(small), color, mask, index);
      tack(lastRow.end, lastRow.start, color);
      lastRow = null;
    }
    if (!stitchCount) throw new Error('No areas are wide enough to stitch. Increase the design size or choose bolder artwork.');

    for (const run of runs) {
      run.start = run.stitches[0];
      run.end = run.stitches.at(-1);
    }
    shortenJumps(runs, startPosition);

    const commands = [];
    let previous = null;
    for (const { stitches, start, end, reversed } of runs) {
      if (previous && previous.color !== start.color) {
        commands.push({ kind: 'color', x: previous.x, y: previous.y, color: start.color });
      }
      commands.push({ ...start, kind: previous ? 'trim' : 'jump' });
      if (reversed) stitches.reverse();
      for (const stitch of stitches) commands.push(stitch);
      previous = end;
    }
    const threadReferences = BrotherThreads.match(threads);
    return { commands, threads: threadReferences.map(thread => thread.rgb), threadReferences,
      bounds: Pes.measure(commands), version: '6' };
  }

  return { convert };
})();
