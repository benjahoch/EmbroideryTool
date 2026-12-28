(() => {
  'use strict';
  const get = id => document.getElementById(id);
  const canvas = get('preview');
  const context = canvas.getContext('2d');
  const settings = get('settings');
  const stage = get('stage');
  const state = { mode: 'image', view: 'stitches', file: null, source: null, design: null, exported: null, load: 0 };
  let cancelPesWorker = null;
  const format = new Intl.NumberFormat();
  const millimeters = value => (value / 10).toFixed(1);
  const hexColor = rgb => '#' + rgb.map(channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase();
  const isImage = () => state.mode === 'image';

  function settingsValue() {
    return {
      hoop: get('hoop').value.split(',').map(Number), size: get('size').valueAsNumber,
      colors: get('colors').valueAsNumber, spacing: get('spacing').valueAsNumber,
      length: get('length').valueAsNumber, overlap: get('overlap').valueAsNumber,
      removeWhite: get('white').checked, underlay: get('underlay').checked
    };
  }

  function message(text = '', error = false) {
    const status = get('status');
    status.hidden = !text;
    status.textContent = text;
    status.classList.toggle('error', error);
  }

  function makePreview() {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const ratio = Math.min(devicePixelRatio || 1, 3);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const { design, source, view } = state;
    const showingSource = source && view === 'source';
    get('empty-preview').hidden = !!(showingSource || design);
    stage.classList.toggle('stitch-view', !!design && !showingSource);
    const scale = get('scale');
    scale.hidden = true;

    if (showingSource) {
      const fit = Math.min((width - 38) / source.width, (height - 38) / source.height);
      const w = source.width * fit, h = source.height * fit;
      context.drawImage(source, (width - w) / 2, (height - h) / 2, w, h);
      return;
    }
    if (!design) return;

    const { commands, bounds, threads } = design;
    const fit = Math.min((width - 50) / Math.max(100, bounds.width), (height - 52) / Math.max(100, bounds.height));
    const mapX = x => (width - bounds.width * fit) / 2 + (x - bounds.left) * fit;
    const mapY = y => (height - bounds.height * fit) / 2 + (y - bounds.top) * fit;
    canvas.setAttribute('aria-label', `${format.format(bounds.stitches)} stitches, ${threads.length} color blocks`);
    context.lineJoin = 'round'; context.lineCap = 'round';
    context.lineWidth = Math.max(1, 3.8 * fit);
    const paths = threads.map(() => new Path2D());
    const travel = new Path2D();
    const showTravel = get('show-travel').checked;
    let prev = null, penColor = -1;
    for (const point of commands) {
      const x = mapX(point.x), y = mapY(point.y);
      if (point.kind === 'stitch') {
        const path = paths[point.color];
        if (point.color !== penColor) path.moveTo(prev ? mapX(prev.x) : x, prev ? mapY(prev.y) : y);
        path.lineTo(x, y);
        penColor = point.color;
      } else {
        if (showTravel && prev && point.kind !== 'color') {
          travel.moveTo(mapX(prev.x), mapY(prev.y));
          travel.lineTo(x, y);
        }
        penColor = -1;
      }
      prev = point;
    }
    paths.forEach((path, i) => { context.strokeStyle = hexColor(threads[i]); context.stroke(path); });
    if (showTravel) {
      context.lineWidth = 1; context.strokeStyle = '#692b20'; context.setLineDash([4, 3]);
      context.stroke(travel); context.setLineDash([]);
    }
    const bar = 100 * fit;
    scale.hidden = bar < 12 || bar > 130;
    scale.firstElementChild.style.width = `${bar}px`;
  }

  function render() {
    const { file, design, source, view, exported } = state;
    const inImageMode = isImage();
    get('file-name').textContent = file?.name ?? 'Stitch preview';
    get('file-info').textContent = inImageMode ? file?.description ?? 'Choose an image to begin' : `PES v${design.version} · ${design.name || 'Embroidery design'}`;
    get('download').hidden = !inImageMode;
    get('download').disabled = !exported;
    settings.hidden = !inImageMode;
    get('generate').disabled = !source;
    get('inspect-note').hidden = inImageMode;
    get('show-source').disabled = !source;
    get('show-source').setAttribute('aria-pressed', String(view === 'source'));
    get('show-stitches').setAttribute('aria-pressed', String(view === 'stitches'));
    get('travel-option').hidden = view !== 'stitches' || !design;
    const b = design?.bounds;
    get('stat-size').textContent = b ? `${millimeters(b.width)} × ${millimeters(b.height)} mm` : '—';
    get('stat-stitches').textContent = b ? format.format(b.stitches) : '—';
    get('stat-colors').textContent = b ? format.format(design.threads.length) : '—';
    get('stat-jumps').textContent = b ? format.format(b.jumps + b.trims) : '—';
    const brother = design?.threadReferences?.every(thread => thread.brand === 'Brother' &&
      thread.chart === 'Embroidery' && thread.name && thread.code);
    get('thread-heading').textContent = brother ? 'Brother Embroidery thread order' : 'Thread order';
    const swatches = design?.threads.map((rgb, i) => {
      const hex = hexColor(rgb);
      const li = document.createElement('li'), swatch = document.createElement('span');
      swatch.className = 'swatch'; swatch.style.backgroundColor = hex;
      swatch.setAttribute('aria-hidden', 'true');
      const thread = design.threadReferences?.[i];
      li.title = hex;
      li.append(swatch, brother ? `${thread.name} · ${thread.code}` : hex);
      return li;
    }) ?? [];
    get('threads').replaceChildren(...swatches);
    makePreview();
  }

  get('open-image').onclick = () => get('image-file').click();
  get('inspect').onclick = () => get('pes-file').click();
  get('example').onclick = showExample;
  get('show-stitches').onclick = () => { state.view = 'stitches'; render(); };
  get('show-source').onclick = () => { state.view = 'source'; render(); };
  get('show-travel').onchange = makePreview;
  get('image-file').onchange = event => {
    const file = event.target.files[0]; event.target.value = '';
    if (file) loadImage(file);
  };
  get('pes-file').onchange = event => {
    const file = event.target.files[0]; event.target.value = '';
    if (file) loadPes(file);
  };

  const dropZone = get('drop-zone');
  window.addEventListener('dragover', event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); });
  window.addEventListener('drop', event => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault(); dropZone.classList.remove('dragging');
    const file = event.dataTransfer.files[0];
    if (/\.pes$/i.test(file.name)) loadPes(file);
    else loadImage(file);
  });
  dropZone.addEventListener('dragover', event => {
    if (event.dataTransfer.types.includes('Files')) dropZone.classList.add('dragging');
  });
  dropZone.addEventListener('dragleave', event => {
    if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove('dragging');
  });

  settings.addEventListener('input', () => {
    state.exported = null;
    get('download').disabled = true;
    if (state.source) message('Settings changed. Update the stitch preview to apply them.');
  });
  settings.addEventListener('submit', event => { event.preventDefault(); generate(); });

  function beginLoad(statusText = '') {
    const ticket = ++state.load;
    cancelPesWorker?.();
    message(statusText);
    return ticket;
  }

  async function loadImage(file) {
    const ticket = beginLoad();
    try {
      if (file.size > 50 * 1024 ** 2) throw new Error('Choose a JPEG, PNG, or BMP file smaller than 50 MB.');
      const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
      const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
      const png = [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
      const bmp = bytes[0] === 0x42 && bytes[1] === 0x4d;
      if (!(jpeg || png || bmp)) throw new Error('Choose a valid JPEG, PNG, or BMP image.');
      const url = URL.createObjectURL(file);
      try {
        const image = new Image();
        image.src = url;
        try { await image.decode(); }
        catch { throw new Error('The browser could not decode this image. Try saving it again as JPEG, PNG, or BMP.'); }
        if (ticket !== state.load) return;
        const w = image.naturalWidth, h = image.naturalHeight;
        const scale = 640 / Math.max(w, h);
        const source = newCanvas(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
        const ctx = source.getContext('2d', { willReadFrequently: true });
        ctx.imageSmoothingEnabled = scale < 1;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(image, 0, 0, source.width, source.height);
        setSource(source, { name: file.name, description: `${w} × ${h} px · ${jpeg ? 'JPEG' : png ? 'PNG' : 'BMP'}` });
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch (error) {
      if (ticket === state.load) message(error.message, true);
    }
  }

  function inspectPesInWorker(worker, data) {
    return new Promise((resolve, reject) => {
      const startupTimeout = setTimeout(stop, 5_000);

      function finish() {
        clearTimeout(startupTimeout);
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        worker.terminate();
        cancelPesWorker = null;
      }
      function stop() {
        finish();
        resolve(null);
      }
      function fail() {
        finish();
        reject(new Error('The PES inspector stopped unexpectedly. Reload the page and try again.'));
      }
      function receiveDesign({ data: result }) {
        finish();
        if (result?.design) resolve(result.design);
        else reject(new Error(result?.error ?? 'The PES inspector did not return a design.'));
      }

      cancelPesWorker = stop;
      worker.onerror = worker.onmessageerror = stop;
      worker.onmessage = ({ data: result }) => {
        if (result?.ready !== true) { stop(); return; }
        clearTimeout(startupTimeout);
        worker.onmessage = receiveDesign;
        worker.onerror = worker.onmessageerror = fail;
        // Keep the input available for the batched reader until the worker has loaded the parser.
        try { worker.postMessage(data, [data]); }
        catch (error) { finish(); reject(error); }
      };
    });
  }

  async function inspectPes(data, ticket) {
    let worker;
    // Browsers can restrict loading a worker script from a file: page.
    if (location.protocol !== 'file:' && typeof Worker === 'function') {
      try { worker = new Worker('pes-worker.js'); }
      catch (error) {
        if (error.name !== 'SecurityError' && error.name !== 'NetworkError') throw error;
      }
    }
    if (worker) {
      const design = await inspectPesInWorker(worker, data);
      if (design !== null || ticket !== state.load) return design;
    }

    const reader = Pes.readSteps(new Uint8Array(data));
    while (ticket === state.load) {
      const batch = reader.next();
      if (batch.done) return batch.value;
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    return null;
  }

  async function loadPes(file) {
    const ticket = beginLoad('Inspecting PES…');
    try {
      if (file.size > 12 * 1024 ** 2) throw new Error('Choose a PES file smaller than 12 MB.');
      const data = await file.arrayBuffer();
      if (ticket !== state.load) return;
      const design = await inspectPes(data, ticket);
      if (ticket !== state.load) return;
      Object.assign(state, { mode: 'pes', view: 'stitches', source: null, exported: null, design, file: { name: file.name } });
      const details = { 'Format signature': design.signature, 'PEC offset': format.format(design.pec) + ' bytes',
        'Color changes': format.format(design.bounds.stops), 'Trim moves': format.format(design.bounds.trims),
        'Thread colors': design.embeddedColors ? 'PES thread chart' : 'PEC palette' };
      const items = Object.entries(details).flatMap(([title, value]) => {
        const dt = document.createElement('dt'), dd = document.createElement('dd');
        dt.textContent = title; dd.textContent = value;
        return [dt, dd];
      });
      get('pes-details').replaceChildren(...items);
      message(); render();
    } catch (error) {
      if (ticket === state.load) message(error.message, true);
    }
  }

  function generate() {
    if (!state.source) return;
    if (!settings.reportValidity()) { render(); return; }
    const options = settingsValue();
    state.design = null; state.exported = null; state.view = 'stitches';
    try {
      const image = state.source.getContext('2d').getImageData(0, 0, state.source.width, state.source.height);
      const design = Digitizer.convert(image, options);
      state.design = design;
      state.exported = Pes.write(design, state.file.name, options.hoop);
      const { jumps, trims, stops, stitches } = design.bounds;
      if (jumps + trims - stops > Math.max(30, stitches / 100)) {
        message('This design has many separate stitch areas. Fewer colors or simpler artwork can reduce trims.');
      } else message();
    } catch (error) {
      if (!state.design) state.view = 'source';
      message(error.message, true);
    }
    render();
  }

  function setSource(source, file) {
    Object.assign(state, { mode: 'image', file, source, design: null, exported: null, view: 'source' });
    settings.hidden = false;
    message(); render(); generate();
  }

  function newCanvas(width, height) {
    const image = document.createElement('canvas');
    image.width = width; image.height = height;
    return image;
  }

  function showExample() {
    beginLoad();
    const image = newCanvas(580, 580);
    const ctx = image.getContext('2d', { willReadFrequently: true });
    function fill(color, path) { ctx.fillStyle = color; ctx.fill(new Path2D(path)); }

    fill('#2D5745', 'M290 502 Q298 396 294 263 L310 259 Q308 392 310 502 Z');
    fill('#567867', 'M301 424 C223 432 171 390 154 332 C220 333 277 355 301 424 Z');
    fill('#75977C', 'M309 378 C318 310 364 283 427 277 C415 338 377 379 309 378 Z');
    fill('#C66F55', 'M301 244 C264 283 208 279 193 244 C178 206 217 187 253 193 C211 174 202 128 231 107 C258 87 295 112 304 148 C309 106 348 82 376 101 C406 121 398 166 361 191 C405 179 438 206 427 242 C416 282 364 289 328 250 C344 297 317 319 293 313 C260 306 272 271 301 244 Z');
    ctx.fillStyle = '#EDBF68';
    ctx.beginPath(); ctx.arc(307, 204, 31, 0, 2 * Math.PI); ctx.fill();
    setSource(image, { name: 'Wildflower sample.png', description: '580 × 580 px · Sample image' });
  }

  get('download').onclick = () => {
    if (!state.exported) return;
    const url = URL.createObjectURL(new Blob([state.exported], { type: 'application/octet-stream' }));
    const link = document.createElement('a');
    link.href = url; link.download = `${state.file.name.replace(/\.[^.]*$/, '')}.pes`;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  };

  new ResizeObserver(makePreview).observe(stage);
  showExample();
})();
