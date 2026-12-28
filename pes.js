/* Brother PES/PEC layout references are listed in README.md. Coordinates are in tenths of a millimeter. */
globalThis.Pes = (() => {
  'use strict';

  const palette = ('000000 0e1f7c 0a55a3 008777 4b6baf ed171f d15c00 913697 e49acb 915fac ' +
    '9ed67d e8a900 feba35 ffff00 70bc1f ba9800 a8a8a8 7d6f00 ffffb3 4f5556 000000 0b3d91 770176 ' +
    '293133 2a1301 f64a8a b27624 fcbbc5 fe370f f0f0f0 6a1c8a a8ddc4 2584bb feb343 fff36b d0a660 ' +
    'd15400 66ba49 134a46 878787 d8ccc6 435607 fdd9de f993bc 003822 b2afd4 686ab0 efe3b9 f73866 ' +
    'b54b64 132b1a c70156 fe9e32 a8deeb 00673e 4e2990 2f7e20 ffcccc ffd911 095ba6 f0f970 e3f35b ' +
    'ff9900 fff08d ffc8c8').split(' ').map(hex => hex.match(/../g).map(byte => parseInt(byte, 16)));
  const maxInspectionCommands = 150_000;
  const inspectionBatchSize = 4_096;
  const asText = new TextDecoder();
  const asBytes = new TextEncoder();
  const textAt = (bytes, at, length) => asText.decode(bytes.subarray(at, at + length));

  function readThreadChart(bytes, end, version, indices) {
    // The thread chart follows the optional named fields and pattern tables.
    // Fall back to PEC palette colors if the chart layout is absent or unsupported.
    const layout = { '0050': [24], '0055': [24], '0056': [24], '0060': [36], '0070': [36],
      '0080': [36], '0090': [14, 30, 34], '0100': [14, 30, 38] }[version];
    if (!layout) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, end);
    let offset = 16;
    function skipString() { offset += view.getUint8(offset) + 1; }
    function readString() {
      const length = view.getUint8(offset++);
      if (offset + length > end) throw new RangeError('The PES thread text is truncated.');
      const value = textAt(bytes, offset, length);
      offset += length;
      return value;
    }
    function u16() { const value = view.getUint16(offset, true); offset += 2; return value; }
    try {
      for (let i = 0; i < 5; i++) skipString();
      if (layout.length === 3) { offset += layout[0]; skipString(); offset += layout[1]; }
      else offset += layout[0];
      skipString();
      offset += layout[2] ?? 24;
      if (u16() !== 0 || u16() !== 0 || u16() !== 0) return null;
      const count = u16();
      if (!count || count > 255) return null;
      const chart = [];
      for (let i = 0; i < count; i++) {
        const code = readString();
        const rgb = [view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2)];
        offset += 8;
        chart.push({ code, rgb, name: readString(), brand: readString(), chart: readString() });
      }
      if (chart.length >= indices.length) return chart.slice(0, indices.length);
      const mapped = new Map();
      return indices.map(index => {
        if (!mapped.has(index)) mapped.set(index, chart.shift() ?? { rgb: palette[index] });
        return mapped.get(index);
      });
    } catch (error) {
      if (error instanceof RangeError) return null;
      throw error;
    }
  }

  function measure(commands) {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    let stitches = 0, jumps = 0, trims = 0, stops = 0;
    for (const { kind, x, y } of commands) {
      if (kind === 'stitch') {
        left = Math.min(left, x); top = Math.min(top, y);
        right = Math.max(right, x); bottom = Math.max(bottom, y);
        stitches++;
      } else if (kind === 'trim') trims++;
      else if (kind === 'jump') jumps++;
      else if (kind === 'color') stops++;
    }
    if (!stitches) throw new Error('The design contains no needle stitches.');
    return { left, top, right, bottom, width: right - left, height: bottom - top, stitches, jumps, trims, stops };
  }

  function read(bytes) {
    const reader = readSteps(bytes);
    let batch = reader.next();
    while (!batch.done) batch = reader.next();
    return batch.value;
  }

  function* readSteps(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const signature = textAt(bytes, 0, 8);
    if (!/^#PES\d{4}$/.test(signature) || bytes.length < 12) {
      throw new Error('This file is missing a valid PES header.');
    }
    const pec = view.getUint32(8, true);
    const block = pec + 512;
    if (pec < 12 || block + 17 > bytes.length || textAt(bytes, pec, 3) !== 'LA:') {
      throw new Error('The PES header points to a missing or incomplete PEC section.');
    }
    const version = signature.slice(4);
    const name = textAt(bytes, pec + 3, 16).replace(/\0/g, '').trim();
    const colorCount = bytes[pec + 48] + 1;
    if (colorCount === 256) throw new Error('The PEC section does not contain a thread palette.');
    const indices = Array.from(bytes.subarray(pec + 49, pec + 49 + colorCount), index => index % palette.length);
    const chart = readThreadChart(bytes, pec, version, indices);
    const threads = chart ? chart.map(thread => thread.rgb) : indices.map(index => palette[index]);
    const threadReferences = chart?.map((thread, i) => ({ ...thread, pecIndex: indices[i] }));
    const end = block + bytes[block + 2] + (bytes[block + 3] << 8) + (bytes[block + 4] << 16);
    let cursor = block + 16;
    if (end <= cursor || end > bytes.length) throw new Error('The PEC stitch block is truncated.');

    function axis(first) {
      if (!(first & 0x80)) return first >= 64 ? first - 128 : first;
      flags |= first & 0x30;
      if (cursor >= end) throw new Error('The PEC file ends inside a stitch command.');
      const value = ((first & 15) << 8) | bytes[cursor++];
      return value >= 2048 ? value - 4096 : value;
    }

    const commands = [];
    let x = 0, y = 0, color = 0, flags = 0, ended = false;
    while (cursor < end) {
      const first = bytes[cursor++];
      if (first === 0xff) { ended = true; break; }
      if (commands.length === maxInspectionCommands) {
        throw new Error('This PES file exceeds the 150,000-command inspection limit.');
      }
      if (commands.length && commands.length % inspectionBatchSize === 0) yield;
      if (first === 0xfe && cursor + 1 < end && bytes[cursor] === 0xb0) {
        cursor += 2;
        if (++color >= colorCount) throw new Error('The stitch commands refer to a missing thread color.');
        commands.push({ kind: 'color', x, y, color });
        continue;
      }
      flags = 0;
      x += axis(first);
      if (cursor >= end) throw new Error('The PEC file ends inside a stitch coordinate.');
      y += axis(bytes[cursor++]);
      const kind = flags & 0x10 ? 'jump' : flags & 0x20 ? 'trim' : 'stitch';
      commands.push({ kind, x, y, color });
    }
    if (!ended) throw new Error('The PEC stitch block is missing its end marker.');
    if (color + 1 !== colorCount) throw new Error('The PEC thread and color change counts disagree.');
    return { name, signature, version: version === '0001' ? '1' : String(Number(version) / 10),
      threads, threadReferences, commands, bounds: measure(commands), pec, embeddedColors: !!chart };
  }

  class Bytes {
    data = [];
    get length() { return this.data.length; }
    byte(n) { this.data.push(n & 255); }
    int(n, size = 2) { for (let i = 0; i < size; i++) this.byte(n >>> (8 * i)); }
    float(n) {
      const view = new DataView(new ArrayBuffer(4));
      view.setFloat32(0, n, true);
      this.int(view.getUint32(0, true), 4);
    }
    text(s) { for (const byte of asBytes.encode(s)) this.byte(byte); }
    string(s, prefix = 1) { this.int(asBytes.encode(s).length, prefix); this.text(s); }
    pad(length, n = 0) { for (let i = 0; i < length; i++) this.byte(n); }
    patch(at, n, size = 2) { for (let i = 0; i < size; i++) this.data[at + i] = (n >>> (8 * i)) & 255; }
    finish() { return Uint8Array.from(this.data); }
  }

  function paletteIndices(threads, references) {
    const options = [];
    const result = new Array(threads.length).fill(0);
    const used = new Set();
    threads.forEach((rgb, thread) => {
      const index = references?.[thread]?.pecIndex;
      if (Number.isInteger(index) && index > 0 && index < palette.length && !used.has(index)) {
        result[thread] = index;
        used.add(index);
        return;
      }
      for (let i = 1; i < palette.length; i++) {
        const [r, g, b] = palette[i].map((value, channel) => rgb[channel] - value);
        options.push({ thread, index: i, distance: 2 * r * r + 4 * g * g + 3 * b * b });
      }
    });
    options.sort((a, b) => a.distance - b.distance);
    for (const { thread, index } of options) {
      if (result[thread] || used.has(index)) continue;
      result[thread] = index;
      used.add(index);
    }
    return result;
  }

  function writeObjects(out, commands, bounds, hoop, colors) {
    out.int(1); out.int(0xffff); out.int(0);
    out.string('CEmbOne', 2);
    out.pad(16);
    [1, 0, 0, 1, (hoop[0] * 10 - bounds.width) / 2,
      (hoop[1] * 10 + bounds.height) / 2].forEach(value => out.float(value));
    [1, 0, 0, bounds.width, bounds.height].forEach(value => out.int(value));
    out.pad(8);
    const sectionCountAt = out.length;
    out.int(0); out.int(0xffff); out.int(0);
    out.string('CSewSeg', 2);

    const sections = [];
    let previous = [0, 0];
    for (const { kind, color, x, y } of commands) {
      const point = [x, y];
      if (kind === 'color') continue;
      if (kind === 'stitch') {
        let last = sections.at(-1);
        if (!last || last.move || last.color !== color || last.points.length === 1000) {
          last = { move: false, color, points: [] };
          sections.push(last);
        }
        last.points.push(point);
      } else {
        sections.push({ move: true, color, points: [previous, point] });
      }
      previous = point;
    }
    if (sections.length > 65535) throw new Error('There are too many disconnected stitch paths to export.');
    out.patch(sectionCountAt, sections.length);
    const log = [];
    sections.forEach(({ move, color, points }, section) => {
      if (!log.length || log.at(-1)[1] !== color) log.push([section, color]);
      if (section) out.int(0x8003);
      out.int(Number(move)); out.int(color); out.int(points.length);
      for (const [x, y] of points) { out.int(x); out.int(y - bounds.height); }
    });
    out.int(log.length);
    for (const [section, color] of log) { out.int(section); out.int(color); }
    out.pad(12);
    for (let i = 0; i < colors; i++) { out.int(i, 4); out.int(0, 4); }
  }

  function thumbnail(commands, bounds, color) {
    const width = 48, height = 38;
    const bitmap = new Uint8Array(width * height / 8);
    const scale = Math.min(40 / Math.max(1, bounds.width), 30 / Math.max(1, bounds.height));
    const xPad = (width - 1 - bounds.width * scale) / 2;
    const yPad = (height - 1 - bounds.height * scale) / 2;
    let previous = null;
    for (const point of commands) {
      if (point.kind !== 'stitch' || (color !== -1 && color !== point.color)) {
        previous = null;
        continue;
      }
      const x = Math.round(xPad + point.x * scale), y = Math.round(yPad + point.y * scale);
      const [x0, y0] = previous ?? [x, y];
      const steps = Math.max(1, Math.abs(x - x0), Math.abs(y - y0));
      for (let i = 0; i <= steps; i++) {
        const col = Math.round(x0 + (x - x0) * i / steps), row = Math.round(y0 + (y - y0) * i / steps);
        bitmap[row * 6 + (col >> 3)] |= 1 << (col & 7);
      }
      previous = [x, y];
    }
    return bitmap;
  }

  function writePec(out, commands, bounds, name, indices, threads) {
    const start = out.length;
    out.text('LA:' + name.slice(0, 16).padEnd(16) + '\r');
    out.pad(12, 0x20);
    [0xff, 0x00, 6, 38].forEach(value => out.byte(value));
    out.pad(12, 0x20);
    out.byte(indices.length - 1);
    indices.forEach(index => out.byte(index));
    out.pad(512 - (out.length - start), 0x20);

    const block = out.length;
    out.pad(5);
    [0x31, 0xff, 0xf0].forEach(value => out.byte(value));
    [bounds.width, bounds.height, 0x1e0, 0x1b0].forEach(value => out.int(value));
    let x = 0, y = 0;
    function axis(delta, flags) {
      if (!flags && delta >= -64 && delta <= 63) out.byte(delta & 0x7f);
      else {
        const value = (delta & 0xfff) | 0x8000 | (flags << 8);
        out.byte(value >> 8); out.byte(value);
      }
    }

    for (const point of commands) {
      if (point.kind === 'color') {
        out.byte(0xfe); out.byte(0xb0); out.byte(point.color % 2 ? 2 : 1);
        continue;
      }
      const dx = point.x - x, dy = point.y - y;
      const pieces = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 2047));
      let lastX = 0, lastY = 0;
      for (let i = 1; i <= pieces; i++) {
        const nextX = Math.round(dx * i / pieces), nextY = Math.round(dy * i / pieces);
        const flag = point.kind === 'stitch' ? 0 : point.kind === 'trim' && i === 1 ? 0x20 : 0x10;
        axis(nextX - lastX, flag); axis(nextY - lastY, flag);
        lastX = nextX; lastY = nextY;
      }
      x = point.x; y = point.y;
    }
    out.byte(0xff);
    out.patch(block + 2, out.length - block, 3);
    for (let color = -1; color < threads.length; color++) {
      thumbnail(commands, bounds, color).forEach(byte => out.byte(byte));
    }
    out.byte(indices.length - 1); indices.forEach(index => out.byte(index));
    out.pad(127 - indices.length, 0x20);
    out.pad(144 * indices.length);
    for (const [r, g, b] of threads) { out.byte(b); out.byte(g); out.byte(r); }
    out.int(0);
  }

  function write(design, filename, hoop) {
    const { threads, threadReferences, bounds } = design;
    if (!threads.length || threads.length > 12) throw new Error('Choose between 1 and 12 thread colors.');
    if (bounds.width > hoop[0] * 10 || bounds.height > hoop[1] * 10) {
      throw new Error(`The design exceeds the ${hoop[0]} × ${hoop[1]} mm hoop. Reduce the size or select a larger hoop.`);
    }
    const commands = design.commands.map(point => ({ ...point, x: point.x - bounds.left, y: point.y - bounds.top }));
    // Color changes retain the previous position. The first move is still relative to (0, 0).
    const name = filename.replace(/\.[^.]*$/, '').normalize('NFKD').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 32) || 'Embroidery';
    const out = new Bytes();
    out.text('#PES0060'); out.int(0, 4);
    out.int(1); out.text('02'); out.string(name); out.pad(4);
    [0, 1, ...hoop, 0, ...hoop, ...hoop, 100, 7, 19, 1, 1, 0, 100, 1, 0].forEach(value => out.int(value));
    out.byte(0);
    [1, 0, 0, 1, 0, 0].forEach(value => out.float(value));
    out.pad(6);
    out.int(threads.length);
    threads.forEach((rgb, i) => {
      const reference = threadReferences?.[i];
      out.string(reference?.code ?? '');
      rgb.forEach(value => out.byte(value)); out.byte(0); out.int(10, 4);
      out.string(reference?.name ?? '#' + rgb.map(value => value.toString(16).padStart(2, '0')).join('').toUpperCase());
      out.string(reference?.brand ?? '');
      out.string(reference?.chart ?? '');
    });
    writeObjects(out, commands, bounds, hoop, threads.length);
    out.patch(8, out.length, 4);
    writePec(out, commands, bounds, name, paletteIndices(threads, threadReferences), threads);
    return out.finish();
  }

  return { read, readSteps, write, measure };
})();
