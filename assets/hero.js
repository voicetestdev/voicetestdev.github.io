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
  const TEXT = color('--text');

  const LANES = 5;
  const PER_LANE = 12;
  const COLS = 4;
  const CELLS = 12;
  const FAIL_CELL = 6;
  const PENDING = 0, RUNNING = 1, PASS = 2, FAILED = 3;
  const QUEUE_CAP = 3;
  const SPAWN_S = 0.38;
  const TRAVEL_S = 0.6;
  const RESOLVE_S = 0.45;
  const HOLD_S = 1.8;
  const TRAIL_STEPS = 10;
  const TRAIL_DT = 0.012;
  const LANE_X = 64;
  const NODE_HALF = 28;
  const POINTER_RADIUS = 120;
  const POINTER_PUSH = 150;

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let w = 0, h = 0;
  let startX = 0, endX = 0, outX0 = 0, outX1 = 0;
  let side = 0, gap = 0, gridLeft = 0, gridTop = 0;
  let time = 0;
  let queue = 0;
  let sinceSpawn = SPAWN_S;
  let hold = 0;
  let pointerActive = false;
  let targetX = 0, targetY = 0;
  let pointerX = 0, pointerY = 0;
  let force = 0;
  let flow = 1, flowTarget = 1;
  let rate = 1, rateTarget = 1;
  let X = 0, Y = 0;

  const cells = new Uint8Array(CELLS);
  const cellTimers = new Float32Array(CELLS);
  const outbound = [];
  const particles = [];
  const STRIDE = (TRAIL_STEPS + 1) * 2;
  const samples = new Float32Array(LANES * PER_LANE * STRIDE);

  const randomSpeed = () => 0.16 + Math.random() * 0.14;

  for (let lane = 0; lane < LANES; lane++) {
    for (let k = 0; k < PER_LANE; k++) {
      particles.push({
        lane,
        t: reduced ? k / PER_LANE : Math.random(),
        speed: randomSpeed(),
        size: reduced ? 3 : 2 + (Math.random() < 0.5),
      });
    }
  }
  if (reduced) resolveAll();

  function resolveAll() {
    for (let i = 0; i < CELLS; i++) cells[i] = i === FAIL_CELL ? FAILED : PASS;
  }

  function rerun() {
    cells.fill(PENDING);
    outbound.length = 0;
    queue = 0;
    hold = 0;
  }

  function point(lane, t) {
    const sy = (lane + 0.5) / LANES * h;
    const cy = 0.5 * h;
    const x1 = startX + (endX - startX) * 0.5;
    const x2 = startX + (endX - startX) * 0.72;
    const u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    X = a * startX + b * x1 + c * x2 + d * endX;
    Y = a * sy + b * sy + c * cy + d * cy;
    if (force < 0.001) return;
    const dx = X - pointerX, dy = Y - pointerY;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist >= POINTER_RADIUS || dist === 0) return;
    const r = dist / POINTER_RADIUS;
    const push = r * (1 - r) * (1 - r) * POINTER_PUSH * force / dist;
    X += dx * push;
    Y += dy * push;
  }

  function update(dt) {
    time += dt;
    force += ((pointerActive ? 1 : 0) - force) * Math.min(1, dt * 8);
    pointerX += (targetX - pointerX) * Math.min(1, dt * 14);
    pointerY += (targetY - pointerY) * Math.min(1, dt * 14);
    flow += (flowTarget - flow) * Math.min(1, dt * 4);
    rate += (rateTarget - rate) * Math.min(1, dt * 4);

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      p.t += p.speed * dt * flow;
      if (p.t >= 1) {
        p.t = 0;
        p.speed = randomSpeed();
        if (queue < QUEUE_CAP) queue++;
      }
    }

    dt *= rate;
    let pending = 0;
    let resolved = 0;
    for (let i = 0; i < CELLS; i++) {
      if (cells[i] === PENDING) {
        pending++;
      } else if (cells[i] === RUNNING) {
        cellTimers[i] += dt;
        if (cellTimers[i] >= RESOLVE_S) cells[i] = i === FAIL_CELL ? FAILED : PASS;
      }
      if (cells[i] >= PASS) resolved++;
    }

    if (resolved === CELLS) {
      hold += dt;
      if (hold >= HOLD_S) rerun();
      return;
    }

    sinceSpawn += dt;
    if (sinceSpawn >= SPAWN_S && queue > 0 && pending > outbound.length) {
      queue--;
      sinceSpawn = 0;
      outbound.push(0);
    }

    for (let i = 0; i < outbound.length; i++) outbound[i] += dt / TRAVEL_S;
    while (outbound.length && outbound[0] >= 1) {
      outbound.shift();
      const next = cells.indexOf(PENDING);
      cells[next] = RUNNING;
      cellTimers[next] = 0;
    }
  }

  function drawTrails(size) {
    ctx.lineWidth = size - 1;
    for (let k = 0; k < TRAIL_STEPS; k++) {
      const fade = 1 - k / TRAIL_STEPS;
      ctx.globalAlpha = 0.5 * fade * fade;
      ctx.beginPath();
      for (let i = 0; i < particles.length; i++) {
        if (particles[i].size !== size) continue;
        const o = i * STRIDE + k * 2;
        ctx.moveTo(samples[o], samples[o + 1]);
        ctx.lineTo(samples[o + 2], samples[o + 3]);
      }
      ctx.stroke();
    }
  }

  function drawGrid() {
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1;
    for (let i = 0; i < CELLS; i++) {
      const x = gridLeft + (i % COLS) * (side + gap);
      const y = gridTop + Math.floor(i / COLS) * (side + gap);
      const state = cells[i];
      ctx.globalAlpha = 1;
      if (state === PENDING) {
        ctx.strokeRect(x + 0.5, y + 0.5, side - 1, side - 1);
        continue;
      }
      if (state === RUNNING) {
        ctx.globalAlpha = 0.5 + 0.5 * Math.sin(time * 12);
        ctx.fillStyle = ACCENT;
      } else {
        ctx.fillStyle = state === PASS ? SUCCESS : FAIL;
      }
      ctx.fillRect(x, y, side, side);
    }
    ctx.globalAlpha = 1;
  }

  function draw() {
    ctx.clearRect(0, 0, w, h);

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const o = i * STRIDE;
      for (let k = 0; k <= TRAIL_STEPS; k++) {
        point(p.lane, Math.max(0, p.t - k * TRAIL_DT * flow));
        samples[o + k * 2] = X;
        samples[o + k * 2 + 1] = Y;
      }
    }

    ctx.strokeStyle = ACCENT;
    drawTrails(2);
    drawTrails(3);

    ctx.fillStyle = ACCENT;
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const o = i * STRIDE;
      ctx.globalAlpha = 0.35 + 0.65 * p.t;
      ctx.fillRect(samples[o] - p.size / 2, samples[o + 1] - p.size / 2, p.size, p.size);
    }

    const cy = 0.5 * h;
    ctx.strokeStyle = TEXT;
    ctx.fillStyle = TEXT;
    ctx.lineWidth = 2;
    for (let i = 0; i < outbound.length; i++) {
      const x = outX0 + (outX1 - outX0) * outbound[i];
      ctx.globalAlpha = 0.3;
      ctx.beginPath();
      ctx.moveTo(Math.max(outX0, x - 18), cy);
      ctx.lineTo(x, cy);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillRect(x - 2, cy - 2, 4, 4);
    }

    drawGrid();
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

  new ResizeObserver(() => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = host.clientWidth;
    h = host.clientHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    side = Math.max(8, Math.round(Math.min(0.035 * w, 0.07 * h)));
    gap = Math.max(2, Math.round(side * 0.34));
    const rows = CELLS / COLS;
    gridLeft = Math.round(0.966 * w - (COLS * side + (COLS - 1) * gap));
    gridTop = Math.round(0.5 * h - (rows * side + (rows - 1) * gap) / 2);
    startX = LANE_X;
    endX = 0.55 * w - NODE_HALF - 2;
    outX0 = 0.55 * w + NODE_HALF + 4;
    outX1 = gridLeft - Math.max(10, 0.02 * w);
    host.style.setProperty('--ci-top', `${gridTop - 6}px`);

    draw();
  }).observe(host);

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
    rerun();
  });
  host.addEventListener('pointerleave', release);
  host.addEventListener('pointercancel', release);

  document.querySelectorAll('[data-flow]').forEach(el => {
    el.addEventListener('pointerenter', () => {
      flowTarget = Number(el.dataset.flow);
      rateTarget = Number(el.dataset.rate || 1);
      host.dataset.focus = el.dataset.focus || '';
    });
    el.addEventListener('pointerleave', () => {
      flowTarget = 1;
      rateTarget = 1;
      host.dataset.focus = '';
    });
  });

  new IntersectionObserver(entries => {
    inView = entries[entries.length - 1].isIntersecting;
    sync();
  }).observe(canvas);
  document.addEventListener('visibilitychange', sync);
})();
