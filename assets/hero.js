(function () {
  const canvas = document.getElementById('hero-canvas');
  const ctx = canvas && canvas.getContext('2d');
  if (!ctx) return;

  const host = canvas.parentElement;
  const css = getComputedStyle(document.documentElement);
  const color = name => css.getPropertyValue(name).trim();
  const ACCENT = color('--accent');
  const SUCCESS = color('--success');
  const FAIL = color('--fail');
  const OUTLINE = color('--border-strong');
  const SURFACE = color('--surface-2');
  const TEXT = color('--text');
  const MUTED = color('--muted');
  const MONO = color('--font-mono');

  const NODES = ['Greeting', 'Verify', 'Book', 'Transfer', 'End'];
  const COLUMN = [0, 1, 2, 2, 3];
  const VERIFY = 1, BOOK = 2, TRANSFER = 3, END = 4;
  const SCENARIOS = [
    { node: VERIFY, before: "Ask for the caller's name.", after: 'Ask for name and date of birth.' },
    { node: TRANSFER, before: 'Transfer to the front desk.', after: 'Confirm the reason, then transfer.' },
  ];
  const STOPS = [0, 0.3, 0.44, 0.6, 0.76, 1];
  const LANE_Y = [0.2, 0.68, 0.78, 0.88];
  const REAL = 0, NEW = 3;
  const FIRST = { lanes: [1, 0, 2, 1, 0, 2, 0, 1, 2, 0, 1], gap: 0.28, travel: 2 };
  const SECOND = { lanes: [3, 0, 1, 2, 0, 1, 2, 3, 0, 1, 2, 0], gap: 0.2, travel: 1.6 };
  const FAIL_CALL = 6;
  const RUN = 0, BLOCKED = 1, FIX = 2, RERUN = 3, HOLD = 4;
  const BLOCKED_S = 1.3;
  const FIX_S = 2.4;
  const TYPE_FROM_S = 0.5;
  const TYPE_S = 1.1;
  const FLIP_S = 1.7;
  const HOLD_S = 2;
  const COLS = 4;
  const CELLS = 12;
  const PENDING = 0, PASS = 2, FAILED = 3;
  const TRAIL_STEPS = 16;
  const TRAIL_DT = 0.008;
  const POINTER_RADIUS = 120;
  const POINTER_PUSH = 150;
  const COMPACT_W = 560;

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let w = 0, h = 0;
  let compact = false;
  let startX = 0, endX = 0, cy = 0, highY = 0, lowY = 0;
  let nodeW = 0, nodeH = 0;
  let side = 0, gap = 0, gridLeft = 0, gridTop = 0, gridW = 0, gridH = 0;
  let time = 0;
  let phase = RUN;
  let clock = 0;
  let spawned = 0, arrived = 0, sinceSpawn = FIRST.gap;
  let scenario = 0;
  let version = 12;
  let focus = '';
  let pointerActive = false;
  let targetX = 0, targetY = 0;
  let pointerX = 0, pointerY = 0;
  let force = 0;
  let flow = 1, flowTarget = 1;
  let X = 0, Y = 0;

  const nodeX = new Float32Array(4);
  const nodeState = new Uint8Array(NODES.length);
  const visited = new Uint8Array(NODES.length);
  const heat = new Float32Array(NODES.length);
  const cells = new Uint8Array(CELLS);
  const cellAge = new Float32Array(CELLS);
  const calls = [];

  const clamp = v => v < 0 ? 0 : v > 1 ? 1 : v;
  const nodeY = i => i === BOOK ? highY : i === TRANSFER ? lowY : cy;

  if (reduced) {
    phase = FIX;
    clock = FLIP_S - 0.01;
    visited.fill(1);
    nodeState[SCENARIOS[scenario].node] = 1;
    cellAge.fill(1);
    for (let i = 0; i < FIRST.lanes.length; i++) cells[i] = i === FAIL_CALL ? FAILED : PASS;
  }

  function restart() {
    phase = RUN;
    clock = 0;
    spawned = 0;
    arrived = 0;
    sinceSpawn = FIRST.gap;
    calls.length = 0;
    cells.fill(PENDING);
    nodeState.fill(0);
    visited.fill(0);
    heat.fill(0);
    scenario = (scenario + 1) % SCENARIOS.length;
    version = version >= 98 ? 12 : version + 1;
  }

  function cubic(t, x0, y0, x1, y1, x2, y2, x3, y3) {
    const u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    X = a * x0 + b * x1 + c * x2 + d * x3;
    Y = a * y0 + b * y1 + c * y2 + d * y3;
  }

  function place(lane, route, t) {
    let k = 0;
    while (k < 4 && t > STOPS[k + 1]) k++;
    const u = (t - STOPS[k]) / (STOPS[k + 1] - STOPS[k]);
    const forkY = route ? lowY : highY;
    if (k === 0) {
      const sy = LANE_Y[lane] * h;
      const span = nodeX[0] - startX;
      cubic(u, startX, sy, startX + span * 0.5, sy, startX + span * 0.6, cy, nodeX[0], cy);
    } else if (k === 1) {
      X = nodeX[0] + (nodeX[1] - nodeX[0]) * u;
      Y = cy;
    } else if (k === 2) {
      const mid = (nodeX[1] + nodeX[2]) / 2;
      cubic(u, nodeX[1], cy, mid, cy, mid, forkY, nodeX[2], forkY);
    } else if (k === 3) {
      const mid = (nodeX[2] + nodeX[3]) / 2;
      cubic(u, nodeX[2], forkY, mid, forkY, mid, cy, nodeX[3], cy);
    } else {
      X = nodeX[3] + (endX - nodeX[3]) * u;
      Y = cy;
    }
    if (force < 0.001) return;
    const dx = X - pointerX, dy = Y - pointerY;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist >= POINTER_RADIUS || dist === 0) return;
    const r = dist / POINTER_RADIUS;
    const push = r * (1 - r) * (1 - r) * POINTER_PUSH * force / dist;
    X += dx * push;
    Y += dy * push;
  }

  function run(plan, next) {
    const fork = SCENARIOS[scenario].node === TRANSFER;
    while (spawned < plan.lanes.length && sinceSpawn >= plan.gap) {
      sinceSpawn -= plan.gap;
      const lane = plan.lanes[spawned];
      const failing = phase === RUN && spawned === FAIL_CALL;
      calls.push({
        lane,
        route: failing || lane === NEW ? +fork : +(spawned % 3 === 2),
        t: 0,
        cell: spawned,
        failing,
        red: false,
      });
      spawned++;
    }
    if (arrived === plan.lanes.length) {
      phase = next;
      clock = 0;
    }
  }

  function update(dt) {
    time += dt;
    force += ((pointerActive ? 1 : 0) - force) * Math.min(1, dt * 8);
    pointerX += (targetX - pointerX) * Math.min(1, dt * 14);
    pointerY += (targetY - pointerY) * Math.min(1, dt * 14);
    flow += (flowTarget - flow) * Math.min(1, dt * 4);
    dt *= flow;
    clock += dt;

    for (let i = 0; i < NODES.length; i++) heat[i] = Math.max(0, heat[i] - dt * 1.2);
    for (let i = 0; i < CELLS; i++) cellAge[i] += dt;

    const travel = phase === RERUN ? SECOND.travel : FIRST.travel;
    for (let i = calls.length - 1; i >= 0; i--) {
      const c = calls[i];
      const before = c.t;
      c.t += dt / travel;
      for (let k = 0; k < 4; k++) {
        const stop = STOPS[k + 1];
        if (before >= stop || c.t < stop) continue;
        const n = k === 2 ? BOOK + c.route : k === 3 ? END : k;
        heat[n] = 1;
        visited[n] = 1;
        if (c.failing && n === SCENARIOS[scenario].node) {
          c.red = true;
          nodeState[n] = 1;
        }
      }
      if (c.t >= 1) {
        cells[c.cell] = c.red ? FAILED : PASS;
        cellAge[c.cell] = 0;
        calls.splice(i, 1);
        arrived++;
      }
    }

    if (phase === RUN) {
      sinceSpawn += dt;
      run(FIRST, BLOCKED);
    } else if (phase === BLOCKED) {
      if (clock >= BLOCKED_S) {
        phase = FIX;
        clock = 0;
      }
    } else if (phase === FIX) {
      if (clock >= FLIP_S) nodeState[SCENARIOS[scenario].node] = 2;
      if (clock >= FIX_S) {
        phase = RERUN;
        clock = 0;
        spawned = 0;
        arrived = 0;
        sinceSpawn = SECOND.gap;
        cells.fill(PENDING);
      }
    } else if (phase === RERUN) {
      sinceSpawn += dt;
      run(SECOND, HOLD);
    } else if (clock >= HOLD_S) {
      restart();
    }
  }

  function box(x, y, bw, bh, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + bw, y, x + bw, y + bh, r);
    ctx.arcTo(x + bw, y + bh, x, y + bh, r);
    ctx.arcTo(x, y + bh, x, y, r);
    ctx.arcTo(x, y, x + bw, y, r);
    ctx.closePath();
  }

  function lanePath(lane) {
    const sy = LANE_Y[lane] * h;
    const span = nodeX[0] - startX;
    ctx.beginPath();
    ctx.moveTo(startX, sy);
    ctx.bezierCurveTo(startX + span * 0.5, sy, startX + span * 0.6, cy, nodeX[0], cy);
    ctx.stroke();
  }

  function drawInputs() {
    ctx.lineWidth = 1;
    ctx.strokeStyle = ACCENT;
    ctx.globalAlpha = 0.22;
    for (let lane = 0; lane < NEW; lane++) lanePath(lane);

    ctx.textAlign = 'left';
    ctx.globalAlpha = 1;
    ctx.fillStyle = focus === 'real' ? TEXT : MUTED;
    ctx.fillText('Real calls', 0, LANE_Y[REAL] * h);
    ctx.fillStyle = MUTED;
    ctx.fillText('Simulated', 0, (LANE_Y[1] + LANE_Y[2]) / 2 * h);

    if (phase === RUN) return;
    const fixed = phase >= RERUN;
    const drop = phase === BLOCKED ? clamp(clock / 0.8) : 1;
    const reveal = phase === BLOCKED ? clamp((clock - 0.7) / 0.5) : 1;
    const span = nodeX[0] - startX;
    const realY = LANE_Y[REAL] * h + 4;
    const newY = LANE_Y[NEW] * h;
    const fromX = startX + span * 0.22;
    const x1 = fromX + span * 0.1, y1 = realY + (newY - realY) * 0.45;
    const x2 = startX + span * 0.16, y2 = realY + (newY - realY) * 0.85;

    ctx.strokeStyle = FAIL;
    ctx.fillStyle = FAIL;
    ctx.setLineDash([2, 4]);
    ctx.globalAlpha = fixed ? 0.2 : phase === BLOCKED ? 0.5 * clamp(clock / 0.2) : 0.5;
    ctx.beginPath();
    ctx.moveTo(fromX, realY);
    ctx.bezierCurveTo(x1, y1, x2, y2, startX, newY);
    ctx.stroke();
    if (drop < 1) {
      cubic(drop * drop * (3 - 2 * drop), fromX, realY, x1, y1, x2, y2, startX, newY);
      ctx.globalAlpha = 1;
      ctx.fillRect(X - 2, Y - 2, 4, 4);
    }

    ctx.strokeStyle = fixed ? ACCENT : FAIL;
    ctx.fillStyle = fixed ? ACCENT : FAIL;
    ctx.setLineDash([3, 4]);
    ctx.globalAlpha = 0.6 * reveal;
    lanePath(NEW);
    ctx.setLineDash([]);
    ctx.globalAlpha = reveal;
    ctx.fillText('+ new test', 0, newY);
    ctx.globalAlpha = 1;
  }

  function drawEdges() {
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.moveTo(nodeX[0], cy);
    ctx.lineTo(nodeX[1], cy);
    ctx.moveTo(nodeX[3], cy);
    ctx.lineTo(endX, cy);
    const inMid = (nodeX[1] + nodeX[2]) / 2;
    const outMid = (nodeX[2] + nodeX[3]) / 2;
    for (const y of [highY, lowY]) {
      ctx.moveTo(nodeX[1], cy);
      ctx.bezierCurveTo(inMid, cy, inMid, y, nodeX[2], y);
      ctx.bezierCurveTo(outMid, y, outMid, cy, nodeX[3], cy);
    }
    ctx.stroke();
  }

  function drawCalls() {
    ctx.lineWidth = 2;
    for (let i = 0; i < calls.length; i++) {
      const c = calls[i];
      ctx.strokeStyle = ctx.fillStyle = c.red ? FAIL : ACCENT;
      place(c.lane, c.route, c.t);
      const hx = X, hy = Y;
      let px = X, py = Y;
      for (let k = 1; k <= TRAIL_STEPS; k++) {
        const fade = 1 - k / TRAIL_STEPS;
        place(c.lane, c.route, Math.max(0, c.t - k * TRAIL_DT));
        ctx.globalAlpha = 0.85 * fade * fade;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(X, Y);
        ctx.stroke();
        px = X;
        py = Y;
      }
      ctx.globalAlpha = 1;
      ctx.fillRect(hx - 2, hy - 2, 4, 4);
    }
  }

  function drawNodes() {
    ctx.textAlign = 'center';
    for (let i = 0; i < NODES.length; i++) {
      const x = nodeX[COLUMN[i]] - nodeW / 2;
      const y = nodeY(i) - nodeH / 2;
      box(x, y, nodeW, nodeH, compact ? 4 : 6);
      ctx.globalAlpha = 1;
      ctx.fillStyle = SURFACE;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = OUTLINE;
      ctx.stroke();
      if (nodeState[i] === 1) {
        ctx.strokeStyle = FAIL;
        ctx.globalAlpha = reduced ? 1 : 0.7 + 0.3 * Math.sin(time * 8);
      } else if (nodeState[i] === 2) {
        ctx.strokeStyle = SUCCESS;
      } else {
        ctx.strokeStyle = ACCENT;
        ctx.globalAlpha = Math.max(heat[i], visited[i] * 0.45);
      }
      ctx.stroke();
      if (compact) continue;
      ctx.globalAlpha = 0.6 + 0.4 * visited[i];
      ctx.fillStyle = TEXT;
      ctx.fillText(NODES[i], nodeX[COLUMN[i]], nodeY(i) + 1);
    }
    ctx.globalAlpha = 1;
  }

  function drawVersion() {
    const x = nodeX[0] - nodeW / 2;
    const y = 0.09 * h;
    const flipped = phase > FIX || (phase === FIX && clock >= FLIP_S);
    const old = `v${version}`;
    ctx.textAlign = 'left';
    ctx.fillStyle = MUTED;
    ctx.fillText('agent', x, y);
    const at = x + ctx.measureText('agent ').width;
    if (!flipped) {
      ctx.fillStyle = TEXT;
      ctx.fillText(old, at, y);
      return;
    }
    const oldW = ctx.measureText(old).width;
    ctx.fillText(old, at, y);
    ctx.fillRect(at, y, oldW, 1);
    ctx.fillStyle = SUCCESS;
    ctx.fillText(`v${version + 1}`, at + ctx.measureText(old + ' ').width, y);
  }

  function drawFix() {
    if (phase < FIX) return;
    const s = SCENARIOS[scenario];
    const lines = compact ? ['+ prompt updated'] : ['- ' + s.before, '+ ' + s.after];
    const pad = compact ? 8 : 12;
    const lineH = compact ? 14 : 18;
    let textW = 0;
    for (const line of lines) textW = Math.max(textW, ctx.measureText(line).width);
    const bw = textW + pad * 2;
    const bh = lines.length * lineH + pad;
    const nx = nodeX[COLUMN[s.node]];
    const x = Math.min(Math.max(nx - 20, 1), w - bw - 1);
    const y = lowY + nodeH / 2 + (compact ? 14 : 20);
    const alpha = phase === FIX ? clamp(clock / 0.3) : 1;

    ctx.globalAlpha = alpha * 0.6;
    ctx.strokeStyle = nodeState[s.node] === 2 ? SUCCESS : FAIL;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(nx, nodeY(s.node) + nodeH / 2);
    ctx.lineTo(nx, y);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.globalAlpha = alpha;
    box(x, y, bw, bh, 6);
    ctx.fillStyle = SURFACE;
    ctx.fill();
    ctx.strokeStyle = OUTLINE;
    ctx.stroke();

    ctx.textAlign = 'left';
    const added = lines[lines.length - 1];
    const typed = phase === FIX ? clamp((clock - TYPE_FROM_S) / TYPE_S) : 1;
    let ty = y + pad / 2 + lineH / 2 + 1;
    if (lines.length > 1) {
      ctx.fillStyle = FAIL;
      ctx.globalAlpha = alpha * 0.75;
      ctx.fillText(lines[0], x + pad, ty);
      ctx.globalAlpha = alpha * 0.45;
      ctx.fillRect(x + pad, ty, ctx.measureText(lines[0]).width, 1);
      ctx.globalAlpha = alpha;
      ty += lineH;
    }
    ctx.fillStyle = SUCCESS;
    ctx.fillText(added.slice(0, 2 + Math.floor((added.length - 2) * typed)), x + pad, ty);
    ctx.globalAlpha = 1;
  }

  function drawGate() {
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1;
    for (let i = 0; i < CELLS; i++) {
      const x = gridLeft + (i % COLS) * (side + gap);
      const y = gridTop + Math.floor(i / COLS) * (side + gap);
      ctx.globalAlpha = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, side - 1, side - 1);
      if (cells[i] === PENDING) continue;
      ctx.globalAlpha = clamp(cellAge[i] / 0.2);
      ctx.fillStyle = cells[i] === PASS ? SUCCESS : FAIL;
      ctx.fillRect(x, y, side, side);
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'right';
    ctx.fillStyle = focus === 'ci' ? TEXT : MUTED;
    ctx.fillText('Release gate', gridLeft + gridW, gridTop - 12);

    const blocked = phase === BLOCKED || phase === FIX;
    if (!blocked && phase !== HOLD) return;
    ctx.globalAlpha = phase === FIX ? 1 : clamp(clock / 0.3);
    ctx.fillStyle = blocked ? FAIL : SUCCESS;
    ctx.fillText(blocked ? `v${version} blocked` : `v${version + 1} passed`, gridLeft + gridW, gridTop + gridH + 14);
    ctx.globalAlpha = 1;
  }

  function draw() {
    ctx.clearRect(0, 0, w, h);
    ctx.font = `11px ${MONO}`;
    ctx.textBaseline = 'middle';
    drawInputs();
    drawEdges();
    drawCalls();
    drawNodes();
    drawVersion();
    drawFix();
    drawGate();
  }

  let raf = 0;
  let last = 0;
  let inView = false;

  function frame(now) {
    update(Math.min((now - last) / 1000, 0.05));
    last = now;
    draw();
    raf = requestAnimationFrame(frame);
  }

  function sync() {
    const run = !reduced && inView && document.visibilityState === 'visible';
    if (run && !raf) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    } else if (!run && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }

  function layout() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = host.clientWidth;
    h = host.clientHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = `11px ${MONO}`;

    compact = w < COMPACT_W;
    cy = 0.44 * h;
    highY = 0.27 * h;
    lowY = 0.61 * h;
    nodeW = compact ? 24 : 68;
    nodeH = compact ? 18 : 30;
    side = Math.max(8, Math.round(Math.min(0.035 * w, 0.07 * h)));
    gap = Math.max(2, Math.round(side * 0.34));
    const rows = CELLS / COLS;
    gridW = COLS * side + (COLS - 1) * gap;
    gridH = rows * side + (rows - 1) * gap;
    gridLeft = w - gridW - 1;
    gridTop = Math.round(cy - gridH / 2);
    startX = Math.ceil(ctx.measureText('+ new test').width) + 10;
    endX = gridLeft - 8;
    const first = compact ? 0.37 : 0.3;
    const step = compact ? 0.11 : 0.13;
    for (let i = 0; i < 4; i++) nodeX[i] = (first + step * i) * w;

    draw();
  }

  new ResizeObserver(layout).observe(host);
  document.fonts.ready.then(layout);

  if (reduced) return;

  function track(e) {
    const rect = host.getBoundingClientRect();
    targetX = e.clientX - rect.left;
    targetY = e.clientY - rect.top;
    if (!pointerActive) {
      pointerX = targetX;
      pointerY = targetY;
      pointerActive = true;
    }
  }

  function release() {
    pointerActive = false;
  }

  host.addEventListener('pointermove', track);
  host.addEventListener('pointerdown', e => {
    track(e);
    restart();
  });
  host.addEventListener('pointerleave', release);
  host.addEventListener('pointercancel', release);

  document.querySelectorAll('[data-flow]').forEach(el => {
    el.addEventListener('pointerenter', () => {
      flowTarget = Number(el.dataset.flow);
      focus = el.dataset.focus || '';
    });
    el.addEventListener('pointerleave', () => {
      flowTarget = 1;
      focus = '';
    });
  });

  new IntersectionObserver(entries => {
    inView = entries[entries.length - 1].isIntersecting;
    sync();
  }).observe(canvas);
  document.addEventListener('visibilitychange', sync);
})();
