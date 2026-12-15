// Animations and data figures of the SimRUN site pages. No dependencies.
// Illustrations use a seeded random generator, so they replay identically; figures marked as results read
// window.SIMRUN_EXAMPLES, which tools/site_examples.py writes from real runs.
(() => {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const COLORS = { cream: "#f4ede0", coral: "#ff6b5b", coralSoft: "#ffab9f", mint: "#7fd1b9", amber: "#f2c66d",
                   muted: "#c5cedf", dim: "#8d9bb5", navy: "#14213d" };
  // On phones each figure is laid out for a 340-unit-wide box (stacked rather than side by side).
  const NARROW = window.matchMedia("(max-width: 700px)").matches;
  const narrowBox = (svg, height) => {
    if (!NARROW) return false;
    svg.setAttribute("viewBox", `0 0 340 ${height}`);
    svg.closest(".scroll")?.classList.remove("scroll");
    return true;
  };
  const HUES = ["#ffab9f", "#7fd1b9", "#f2c66d", "#9fb8ff", "#e7a6ff", "#f4ede0", "#8fe0e8", "#ffcf9e"];

  function el(tag, attrs = {}, parent = null, text = null) {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text !== null) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  }
  function rng(seed) {  // mulberry32
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const expo = (r, mean) => -Math.log(1 - r()) * mean;
  const normal = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const fmt = (n, d = 0) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const node = (parent, x, y, w, h, label, sub, cls = "") => {
    const g = el("g", { class: `svg-node ${cls}`, transform: `translate(${x},${y})` }, parent);
    el("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: 10 }, g);
    el("text", { x: 0, y: sub ? -3 : 5, "text-anchor": "middle" }, g, label);
    if (sub) el("text", { x: 0, y: 14, "text-anchor": "middle", class: "svg-small" }, g, sub);
    return g;
  };

  // A figure animates when it scrolls into view, and again on its Replay button. `make(svg)` builds it
  // and returns {step(elapsedMs) -> bool done}. With reduced motion the last frame is drawn at once.
  function figure(id, make) {
    const svg = document.getElementById(id);
    if (!svg) return;
    let frame = 0;
    const start = () => {
      cancelAnimationFrame(frame);
      svg.replaceChildren();
      const anim = make(svg);
      if (reduced) { anim.step(Infinity); return; }
      const t0 = performance.now();
      const tick = (now) => { if (!anim.step(now - t0)) frame = requestAnimationFrame(tick); };
      frame = requestAnimationFrame(tick);
    };
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { seen.disconnect(); start(); }
    }, { threshold: 0.35 });
    seen.observe(svg);
    const name = svg.id === "paired-lanes" ? "paired" : svg.id;
    document.querySelectorAll(`[data-replay="${name}"]`).forEach((b) => b.addEventListener("click", start));
  }

  // --- the pipeline (hero) ------------------------------------------------------------------------
  function pipeline() {
    const svg = document.getElementById("pipeline");
    if (!svg) return;
    const stages = [["Model", ".sim, drawing or agent"], ["Check", "compiler + echo"], ["Simulate", "C++ event engine"],
                    ["Analyse", "replications, intervals"], ["Optimize", "search the sizes"], ["Review", "report, SQL, MCP"]];
    const N = narrowBox(svg, 410);
    // positions: a row on wide screens, a column on phones
    const P = stages.map((_, i) => (N ? [150, 34 + i * 68] : [90 + i * 184, 92]));
    const xs = P.map((p) => p[0]);
    const y = 92;
    for (let i = 0; i < stages.length - 1; i++) {
      const d = N ? `M150,${P[i][1] + 24} L150,${P[i + 1][1] - 24}` : `M${xs[i] + 70},${y} L${xs[i + 1] - 70},${y}`;
      el("path", { d, class: "svg-edge" }, svg);
      for (let k = 0; k < 2; k++) {
        const dot = el("circle", { r: 3.2, class: "svg-dot" }, svg);
        if (!reduced) el("animateMotion", { dur: "2.4s", repeatCount: "indefinite", begin: `-${k * 1.2 + i * 0.25}s`, path: d }, dot);
        else dot.setAttribute("transform", `translate(${(xs[i] + xs[i + 1]) / 2},${(P[i][1] + P[i + 1][1]) / 2})`);
      }
    }
    // the optimizer proposes candidates back to the simulator
    const back = N ? `M245,${P[4][1]} C312,${P[4][1]} 312,${P[2][1]} 245,${P[2][1]}`
                   : `M${xs[4]},${y - 28} C${xs[4]},${y - 82} ${xs[2]},${y - 82} ${xs[2]},${y - 28}`;
    el("path", { d: back, class: "svg-edge dashed" }, svg);
    if (N) {
      const my = P[3][1];
      el("text", { x: 326, y: my, "text-anchor": "middle", class: "svg-small", transform: `rotate(90 326 ${my})` }, svg, "candidate designs");
    } else el("text", { x: (xs[2] + xs[4]) / 2, y: y - 70, "text-anchor": "middle", class: "svg-small" }, svg, "candidate designs");
    const dot = el("circle", { r: 3.2, class: "svg-dot fail" }, svg);
    if (!reduced) el("animateMotion", { dur: "3s", repeatCount: "indefinite", path: back }, dot);
    stages.forEach(([label, sub], i) => node(svg, P[i][0], P[i][1], N ? 190 : 140, N ? 48 : 52, label, sub, i === 2 || i === 4 ? "hot" : ""));
  }

  // --- 02 the event loop ----------------------------------------------------------------------------
  function eventLoop(svg) {
    // Requests arrive at api, work there, call db, get the response, respond. Times in ms of simulated time.
    const r = rng(7);
    const events = [];
    let t = 0;
    for (let id = 0; id < 9; id++) {
      t += Math.round(expo(r, 6)) + 1;
      const work = Math.round(expo(r, 3)) + 1, db = Math.round(expo(r, 6)) + 2;
      const chain = [["arrive", "api", t], ["work done", "api", t + work], ["call arrives", "db", t + work + 1],
                     ["db done", "db", t + work + 1 + db], ["response", "api", t + work + 2 + db],
                     ["respond", "users", t + work + 4 + db]];
      chain.forEach(([what, where, at], k) => events.push({ id, what, where, at, after: k ? events.length - 1 : null, k }));
    }
    // arrivals are scheduled by the source one after another
    const arrivals = events.filter((e) => e.k === 0);
    arrivals.forEach((e, i) => { e.after = i ? events.indexOf(arrivals[i - 1]) : -1; });

    const N = narrowBox(svg, 500);
    const pos = N ? { users: [62, 470], api: [170, 404], db: [278, 470] } : { users: [330, 250], api: [462, 140], db: [590, 250] };
    el("text", { x: 18, y: 28, class: "svg-small" }, svg, "FUTURE EVENTS (sorted by time)");
    el("path", { d: `M${pos.users} L${pos.api} L${pos.db}`, class: "svg-edge" }, svg);
    node(svg, ...pos.users, 92, 40, "users", "workload");
    node(svg, ...pos.api, 92, 40, "api", null, "hot");
    node(svg, ...pos.db, 92, 40, "db");
    const clock = el("text", N ? { x: 18, y: 346, class: "svg-label", style: "font-size:22px" }
                               : { x: 620, y: 34, "text-anchor": "end", class: "svg-label", style: "font-size:22px" }, svg, "t = 0 ms");
    el("text", N ? { x: 18, y: 366, class: "svg-small" } : { x: 620, y: 54, "text-anchor": "end", class: "svg-small" }, svg, "simulated clock");
    const rows = [];
    for (let i = 0; i < 7; i++) {
      const g = el("g", { transform: `translate(18,${46 + i * 38})` }, svg);
      el("rect", { width: N ? 304 : 236, height: 32, rx: 7, fill: i ? "#14213d" : "#ff6b5b22", stroke: i ? "#f4ede030" : "#ff6b5b" }, g);
      const dot = el("circle", { cx: 16, cy: 16, r: 5 }, g);
      const time = el("text", { x: 30, y: 21, class: "svg-mono" }, g);
      const what = el("text", { x: 92, y: 21, class: "svg-small" }, g);
      rows.push({ g, dot, time, what });
    }
    const dots = new Map();
    const processed = new Set();
    const order = events.map((e, i) => ({ ...e, i }));
    const scheduled = () => order.filter((e) => !processed.has(e.i) && (e.after === -1 || processed.has(e.after)))
      .sort((a, b) => a.at - b.at || a.i - b.i);
    const draw = () => {
      const next = scheduled();
      rows.forEach((row, i) => {
        const e = next[i];
        row.g.style.opacity = e ? 1 : 0.25;
        row.dot.setAttribute("fill", e ? HUES[e.id % HUES.length] : "none");
        row.time.textContent = e ? `${String(e.at).padStart(3, " ")} ms` : "";
        row.what.textContent = e ? `r${e.id + 1} ${e.what}` : "";
      });
      return next;
    };
    draw();
    const STEP = 650;
    let done = 0;
    return {
      step(ms) {
        const want = Math.min(order.length, Math.floor(ms / STEP));
        while (done < want) {
          const e = scheduled()[0];
          processed.add(e.i);
          clock.textContent = `t = ${e.at} ms`;
          let dot = dots.get(e.id);
          if (!dot) {
            dot = el("circle", { r: 6, fill: HUES[e.id % HUES.length], style: "transition: transform .45s ease, opacity .45s" }, svg);
            dot.setAttribute("transform", `translate(${pos.users[0]},${pos.users[1]})`);
            dots.set(e.id, dot);
          }
          const [x, y] = pos[e.where];
          const off = ((e.id % 3) - 1) * 13;
          dot.getBoundingClientRect();  // commit the start position before the transition
          dot.setAttribute("transform", `translate(${x + off},${y - 30 + (e.where === "users" ? 30 : 0)})`);
          if (e.what === "respond") dot.style.opacity = 0;
          done++;
          draw();
        }
        return done >= order.length;
      },
    };
  }

  // --- 03 inside a service ----------------------------------------------------------------------------
  function service(svg) {
    const r = rng(11);
    const CORES = 4, LIMIT = 12, HORIZON = 60, MS = 15000;
    // simulate first (a small M/M/4/K queue whose arrival rate rises at 30 s), then replay the states
    const rate = (t) => (t < 30 ? 2.8 : 4.6);
    let t = 0, nextArrival = expo(r, 1 / rate(0));
    const cores = Array(CORES).fill(null), queue = [], frames = [], done = [];
    let dropped = 0, busyTime = 0, id = 0;
    while (t < HORIZON) {
      const dt = 0.05;
      t += dt;
      busyTime += cores.filter(Boolean).length * dt;
      for (let c = 0; c < CORES; c++) {
        if (cores[c] && cores[c].end <= t) { done.push({ at: t, latency: t - cores[c].born }); cores[c] = null; }
        if (!cores[c] && queue.length) { const job = queue.shift(); job.end = t + expo(r, 1); cores[c] = job; }
      }
      while (nextArrival <= t) {
        const job = { id: id++, born: nextArrival };
        const free = cores.findIndex((c) => !c);
        if (free >= 0) { job.end = t + expo(r, 1); cores[free] = job; } else if (queue.length < LIMIT) queue.push(job); else dropped++;
        nextArrival += expo(r, 1 / rate(nextArrival));
      }
      const recent = done.filter((d) => d.at > t - 5);
      frames.push({ t, cores: cores.map((c) => c && c.id), queue: queue.map((q) => q.id), dropped,
                    util: busyTime / (t * CORES), latency: recent.length ? recent.reduce((s, d) => s + d.latency, 0) / recent.length : 0,
                    rate: rate(t) });
    }

    // phones: arrivals, queue, cores and charts stacked; wide: queue and cores side by side
    const N = narrowBox(svg, 412);
    const QX = N ? 20 : 76, QY = N ? 92 : 96, QS = N ? 25 : 26, CX1 = N ? 320 : 620, MID = N ? 170 : 320, C0 = N ? 262 : 178;
    el("text", { x: 20, y: 30, class: "svg-small" }, svg, "ARRIVALS");
    const rateText = el("text", { x: 20, y: 50, class: "svg-label" }, svg);
    if (!N) el("path", { d: "M20,110 L66,110", class: "svg-edge" }, svg);
    el("text", { x: QX, y: N ? 82 : 70, class: "svg-small" }, svg, `QUEUE (limit ${LIMIT})`);
    const slots = [];
    for (let i = 0; i < LIMIT; i++) {
      el("rect", { x: QX + i * QS, y: QY, width: QS - 4, height: 28, rx: 5, fill: "none", stroke: "#f4ede030" }, svg);
      slots.push(el("circle", { cx: QX + (QS - 4) / 2 + (LIMIT - 1 - i) * QS, cy: QY + 14, r: 7 }, svg));
    }
    el("text", { x: N ? 20 : 410, y: N ? 150 : 30, class: "svg-small" }, svg, "CORES");
    const coreDots = [];
    for (let c = 0; c < CORES; c++) {
      const x = N ? 20 + c * 62 : 410 + (c % 2) * 62, y = N ? 160 : 44 + Math.floor(c / 2) * 62;
      el("rect", { x, y, width: 54, height: 54, rx: 9, fill: "#14213d", stroke: "#f4ede070" }, svg);
      coreDots.push(el("circle", { cx: x + 27, cy: y + 27, r: 9 }, svg));
    }
    if (!N) el("path", { d: "M546,110 L620,110", class: "svg-edge" }, svg);
    const dropText = el("text", N ? { x: 320, y: 150, "text-anchor": "end", class: "svg-small" } : { x: 620, y: 92, "text-anchor": "end", class: "svg-small" }, svg);
    // strip charts: utilization and mean latency
    const chart = (y, label, max, color) => {
      el("text", { x: 20, y: y - 6, class: "svg-small" }, svg, label);
      el("line", { x1: 20, x2: CX1, y1: y + 46, y2: y + 46, class: "svg-axis" }, svg);
      const line = el("path", { fill: "none", stroke: color, "stroke-width": 2 }, svg);
      const value = el("text", { x: CX1, y: y - 6, "text-anchor": "end", class: "svg-label" }, svg);
      return { line, value, max, y };
    };
    const util = chart(C0, "UTILIZATION", 1, COLORS.amber);
    const lat = chart(C0 + 68, "MEAN LATENCY (last 5 s)", 8, COLORS.coralSoft);
    el("line", { x1: MID, x2: MID, y1: C0 - 10, y2: C0 + 114, stroke: "#f4ede040", "stroke-dasharray": "3 4" }, svg);
    el("text", { x: MID + 6, y: C0 + 122, class: "svg-small" }, svg, "arrivals speed up");
    const path = (key, c, upto) => frames.slice(0, upto).map((f, i) => `${i ? "L" : "M"}${(20 + (f.t / HORIZON) * (CX1 - 20)).toFixed(1)},${(c.y + 46 - Math.min(1, f[key] / c.max) * 46).toFixed(1)}`).join("");
    return {
      step(ms) {
        const k = Math.min(frames.length - 1, Math.floor((Math.min(ms, MS) / MS) * (frames.length - 1)));
        const f = frames[k];
        rateText.textContent = `${f.rate.toFixed(1)} per s  (capacity 4.0)`;
        slots.forEach((s, i) => { const q = f.queue[i]; s.setAttribute("fill", q === undefined ? "none" : HUES[q % HUES.length]); });
        coreDots.forEach((d, c) => { const j = f.cores[c]; d.setAttribute("fill", j === null ? "none" : HUES[j % HUES.length]); });
        dropText.textContent = f.dropped ? `${f.dropped} dropped (queue full)` : "";
        util.line.setAttribute("d", path("util", util, k + 1));
        util.value.textContent = `${Math.round(f.util * 100)}%`;
        lat.line.setAttribute("d", path("latency", lat, k + 1));
        lat.value.textContent = `${f.latency.toFixed(1)} s`;
        return ms >= MS;
      },
    };
  }

  // --- 04 a retry storm (a fluid model, for illustration) ----------------------------------------------
  function retry(svg) {
    const N = narrowBox(svg, 352);
    const X0 = N ? 44 : 50, X1 = N ? 320 : 620, Y0 = 250, Y1 = 40, T = 80, MAXY = 260, MS = 9000;
    const sx = (t) => X0 + (t / T) * (X1 - X0), sy = (v) => Y0 - (Math.min(v, MAXY) / MAXY) * (Y0 - Y1);
    const pts = [];
    let q = 0;
    for (let t = 0; t <= T; t += 0.25) {
      const cap = t >= 20 && t < 40 ? 34 : 100;          // the backend slows down x3 for 20 s
      const wait = q / cap;                               // seconds a new call waits
      const f = 1 / (1 + Math.exp(-(wait - 1) * 8));      // share timing out (timeout 1 s)
      const offered = 70 * (1 + f + f * f);              // two retries for the calls that time out
      q = Math.max(0, Math.min(2000, q + (offered - cap) * 0.25));
      pts.push({ t, cap, offered, good: 70 * (1 - f * f * f) });
    }
    for (let v = 0; v <= 250; v += 50) {
      el("line", { x1: X0, x2: X1, y1: sy(v), y2: sy(v), class: "svg-grid" }, svg);
      el("text", { x: X0 - 8, y: sy(v) + 4, "text-anchor": "end", class: "svg-small" }, svg, v);
    }
    el("rect", { x: sx(20), y: Y1, width: sx(40) - sx(20), height: Y0 - Y1, fill: "#ff6b5b14" }, svg);
    el("text", { x: sx(30), y: N ? Y1 + 16 : Y1 - 10, "text-anchor": "middle", class: "svg-small" }, svg, N ? "3x slower" : "backend 3x slower");
    el("text", { x: X0, y: 280, class: "svg-small" }, svg, "0 s");
    el("text", { x: X1, y: 280, "text-anchor": "end", class: "svg-small" }, svg, `${T} s`);
    el("text", { x: 14, y: 24, class: "svg-small" }, svg, "CALLS PER SECOND");
    const line = (key, color, dash) => el("path", { fill: "none", stroke: color, "stroke-width": 2.2, "stroke-dasharray": dash || "" }, svg);
    const cap = line("cap", COLORS.cream, "5 5"), offered = line("offered", COLORS.coral), good = line("good", COLORS.mint);
    const legend = [["backend capacity", COLORS.cream], ["calls reaching the backend", COLORS.coral], ["requests answered in time", COLORS.mint]];
    legend.forEach(([label, color], i) => {
      const lx = N ? X0 : 70 + i * 190, ly = N ? 296 + i * 19 : 292;
      el("rect", { x: lx, y: ly, width: 10, height: 10, rx: 2, fill: color }, svg);
      el("text", { x: lx + 16, y: ly + 9, class: "svg-small" }, svg, label);
    });
    const note = el("text", { x: N ? X1 : sx(60), y: sy(230), "text-anchor": N ? "end" : "middle", class: "svg-label", fill: COLORS.coralSoft, opacity: 0 }, svg,
      "still failing after it recovered");
    const d = (key, n) => pts.slice(0, n).map((p, i) => `${i ? "L" : "M"}${sx(p.t).toFixed(1)},${sy(p[key]).toFixed(1)}`).join("");
    return {
      step(ms) {
        const n = Math.max(2, Math.ceil((Math.min(ms, MS) / MS) * pts.length));
        cap.setAttribute("d", d("cap", n));
        offered.setAttribute("d", d("offered", n));
        good.setAttribute("d", d("good", n));
        note.setAttribute("opacity", n > pts.length * 0.7 ? 1 : 0);
        return ms >= MS;
      },
    };
  }

  // --- 05 the same requests in two designs ---------------------------------------------------------------
  function paired(svg) {
    const r = rng(5);
    const N_REQ = 14, MS = 9000;
    const reqs = Array.from({ length: N_REQ }, (_, i) => {
      const work = expo(r, 1) + 0.3;
      return { i, born: i * 420 + r() * 200, a: 40 + work * 55 + r() * 0 + (i % 4 === 0 ? 70 : 0), b: 28 + work * 32 };
    });
    // the extra queueing in design A hits the same requests (every 4th, arriving in a burst) in both views
    // phones: the two lanes, then the latency chart below them; wide: side by side
    const N = narrowBox(svg, 492);
    const LANE = N ? 300 : 400, PX = N ? 20 : 440, PW = N ? 300 : 180, PY = N ? 218 : 50, AXIS = N ? 368 : 200;
    const lanes = [["Design A · one database", 70, "a"], ["Design B · read replica", 150, "b"]];
    lanes.forEach(([label, y]) => {
      el("text", { x: 20, y: y - 22, class: "svg-small" }, svg, label.toUpperCase());
      el("line", { x1: 20, x2: 20 + LANE, y1: y, y2: y, class: "svg-axis" }, svg);
    });
    el("text", { x: PX, y: N ? 202 : 28, class: "svg-small" }, svg, "LATENCY OF EACH REQUEST");
    const LX = (ms) => PX + Math.min(ms, 260) / 260 * PW;
    el("line", { x1: PX, x2: PX + PW, y1: AXIS, y2: AXIS, class: "svg-axis" }, svg);
    [0, 100, 200].forEach((v) => el("text", { x: LX(v), y: AXIS + 18, "text-anchor": "middle", class: "svg-small" }, svg, `${v} ms`));
    const dotsA = [], dotsB = [], pairs = [];
    reqs.forEach((q) => {
      const color = HUES[q.i % HUES.length];
      dotsA.push(el("circle", { r: 6, cy: 70, fill: color, opacity: 0 }, svg));
      dotsB.push(el("circle", { r: 6, cy: 150, fill: color, opacity: 0 }, svg));
      const y = PY + q.i * 10.5;
      pairs.push({
        line: el("line", { x1: LX(q.a), x2: LX(q.b), y1: y, y2: y, stroke: color, "stroke-width": 1.4, opacity: 0 }, svg),
        a: el("circle", { cx: LX(q.a), cy: y, r: 3.2, fill: COLORS.coral, opacity: 0 }, svg),
        b: el("circle", { cx: LX(q.b), cy: y, r: 3.2, fill: COLORS.mint, opacity: 0 }, svg),
      });
    });
    const meanA = reqs.reduce((s, q) => s + q.a, 0) / N_REQ, meanB = reqs.reduce((s, q) => s + q.b, 0) / N_REQ;
    const lines = (y, cls, parts, opacity) => {
      const t = el("text", { x: 20, y, class: cls, opacity }, svg);
      parts.forEach((p, i) => el("tspan", { x: 20, dy: i ? (cls === "svg-label" ? 19 : 17) : 0 }, t, p));
      return t;
    };
    const by = Math.round(meanA - meanB);
    const verdict = NARROW ? lines(420, "svg-label", [`Same ${N_REQ} requests: B is faster on`, `every one, by ${by} ms on average.`], 0)
                           : lines(252, "svg-label", [`Same ${N_REQ} requests: B is faster on every one, by ${by} ms on average.`], 0);
    if (NARROW) lines(464, "svg-small", ["Request arrival times and work drawn once,", "used by both designs."], 1);
    else lines(272, "svg-small", ["Request arrival times and work drawn once, used by both designs."], 1);
    const travel = (lat) => lat * 9;  // ms of animation for the request's trip
    return {
      step(ms) {
        let finished = 0;
        reqs.forEach((q, k) => {
          for (const [dots, key] of [[dotsA, "a"], [dotsB, "b"]]) {
            const p = (ms - q.born) / travel(q[key]);
            const dot = dots[k];
            dot.setAttribute("opacity", p > 0 && p < 1 ? 1 : 0);
            dot.setAttribute("cx", 20 + Math.max(0, Math.min(1, p)) * LANE);
            const end = p >= 1;
            pairs[k][key].setAttribute("opacity", end ? 1 : 0);
            if (key === "b" && end && (ms - q.born) / travel(q.a) >= 1) { pairs[k].line.setAttribute("opacity", 0.8); finished++; }
          }
        });
        verdict.setAttribute("opacity", finished === N_REQ ? 1 : 0);
        return ms >= MS && finished === N_REQ;
      },
    };
  }

  // --- 06 a confidence interval narrowing ---------------------------------------------------------------
  function ci(svg) {
    const r = rng(3);
    const NB = narrowBox(svg, 330);
    const TARGET = 100, N = 12, X0 = NB ? 56 : 70, X1 = NB ? 320 : 600, Y0 = 240, Y1 = 40, LO = 50, HI = 140;
    const runs = Array.from({ length: N }, () => 84 + normal(r) * 11);
    const T95 = [0, 12.71, 4.30, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26, 2.23, 2.20, 2.18];
    const sy = (v) => Y0 - ((Math.max(LO, Math.min(HI, v)) - LO) / (HI - LO)) * (Y0 - Y1);
    const sx = (i) => X0 + ((i + 0.5) / N) * (X1 - X0);
    for (let v = 60; v <= 140; v += 20) {
      el("line", { x1: X0, x2: X1, y1: sy(v), y2: sy(v), class: "svg-grid" }, svg);
      el("text", { x: X0 - 8, y: sy(v) + 4, "text-anchor": "end", class: "svg-small" }, svg, `${v} ms`);
    }
    el("line", { x1: X0, x2: X1, y1: sy(TARGET), y2: sy(TARGET), stroke: COLORS.coral, "stroke-width": 1.5, "stroke-dasharray": "6 4" }, svg);
    el("text", { x: X1, y: sy(TARGET) - 8, "text-anchor": "end", class: "svg-small", fill: COLORS.coralSoft }, svg, "SLO: p99 < 100 ms");
    el("text", { x: 14, y: 24, class: "svg-small" }, svg, "P99 OF EACH REPLICATION");
    const band = el("rect", { x: X0, width: X1 - X0, fill: "#7fd1b922", stroke: "none" }, svg);
    const mean = el("line", { x1: X0, x2: X1, stroke: COLORS.mint, "stroke-width": 2 }, svg);
    const dots = runs.map((v, i) => el("circle", { cx: sx(i), cy: sy(v), r: 5, fill: COLORS.cream, opacity: 0 }, svg));
    // phones: three lines (replications, interval, verdict); wide: one line with the verdict at the right
    const label = el("text", { x: NB ? 14 : X0, y: 272, class: "svg-label" }, svg);
    const label2 = NB ? el("text", { x: 14, y: 292, class: "svg-small" }, svg) : null;
    const verdictText = el("text", NB ? { x: 14, y: 318, class: "svg-label" } : { x: X1, y: 272, "text-anchor": "end", class: "svg-label" }, svg);
    const STEP = 900;
    return {
      step(ms) {
        const n = Math.min(N, 5 + Math.max(0, Math.floor((ms - 600) / STEP)));  // SimRUN starts with five
        const xs = runs.slice(0, n);
        const m = xs.reduce((s, v) => s + v, 0) / n;
        const sd = Math.sqrt(xs.reduce((s, v) => s + (v - m) ** 2, 0) / (n - 1));
        const half = T95[n - 1] * sd / Math.sqrt(n);
        dots.forEach((d, i) => d.setAttribute("opacity", i < n ? 1 : 0));
        band.setAttribute("y", sy(m + half));
        band.setAttribute("height", Math.max(1, sy(m - half) - sy(m + half)));
        mean.setAttribute("y1", sy(m)); mean.setAttribute("y2", sy(m));
        const interval = `95% interval ${(m - half).toFixed(1)} to ${(m + half).toFixed(1)}`;
        label.textContent = label2 ? `${n} replications: mean p99 ${m.toFixed(1)} ms` : `${n} replications: ${m.toFixed(1)} ms, ${interval}`;
        if (label2) label2.textContent = interval;
        const met = m + half < TARGET, missed = m - half > TARGET;
        verdictText.textContent = met ? "met" : missed ? "violated" : "uncertain: run more";
        verdictText.setAttribute("fill", met ? COLORS.mint : missed ? COLORS.coral : COLORS.amber);
        return n === N || (met && ms > 600 + STEP * 4);
      },
    };
  }

  // --- 07 the evaluation funnel (real counts from the checkout example) -----------------------------------
  function funnel(svg) {
    const data = window.SIMRUN_EXAMPLES && window.SIMRUN_EXAMPLES.checkout;
    const lv = data ? data.levels : null;
    const total = data ? data.space_size : 1260;
    const looked = data ? data.evaluated : 56;
    const pruned = lv ? lv.pruned_by : { L0: 0, L1: 0, L2: 0 };
    const full = lv ? lv.full : 0;
    const rows = [
      ["designs in the search space", total, null],
      ["looked at by the search", looked, `${fmt(total - looked)} never needed`],
      ["L0 price within budget", looked - pruned.L0, `${pruned.L0} over budget`],
      ["L1 queueing estimate passes", looked - pruned.L0 - pruned.L1, `${pruned.L1} overloaded or too slow`],
      ["L2 a short run passes", looked - pruned.L0 - pruned.L1 - pruned.L2, `${pruned.L2} failed a short run`],
      ["L3 simulated in full", full, data ? `${data.counts.feasible} met every target` : ""],
    ];
    const N = narrowBox(svg, 392);
    const W = N ? 300 : 400, X = 20, ROW = N ? 62 : 50, scale = (n, i) => i === 0 ? W : Math.max(14, (Math.log(n + 1) / Math.log(looked + 1)) * W * 0.86);
    const bars = rows.map(([label, n, side], i) => {
      const y = (N ? 14 : 22) + i * ROW;
      const g = el("g", { opacity: 0 }, svg);
      const w = scale(n, i);
      el("rect", { x: X + (W - w) / 2, y, width: w, height: 34, rx: 8, fill: i === rows.length - 1 ? "#7fd1b955" : i === 0 ? "#f4ede018" : "#ff6b5b26",
                   stroke: i === rows.length - 1 ? COLORS.mint : "#f4ede040" }, g);
      el("text", { x: X + W / 2, y: y + 22, "text-anchor": "middle", class: "svg-label" }, g, `${fmt(n)}  ${label}`);
      if (side) el("text", { x: N ? X + W / 2 : X + W + 18, y: N ? y + 51 : y + 22, "text-anchor": N ? "middle" : "start", class: "svg-small", fill: i === rows.length - 1 ? COLORS.mint : COLORS.muted }, g, side);
      return g;
    });
    const caption = document.getElementById("funnel-caption");
    if (caption && data) caption.textContent = `From the Black Friday checkout example: ${fmt(total)} possible designs, ${looked} looked at, ${full} simulated in full. Real counts from the optimizer's result.`;
    return {
      step(ms) {
        bars.forEach((g, i) => g.setAttribute("opacity", ms > i * 550 ? 1 : 0));
        return ms > bars.length * 550;
      },
    };
  }

  // --- 08 the boundary walk ---------------------------------------------------------------------------------
  function walk(svg) {
    const N = narrowBox(svg, 500);
    const COLS = 8, ROWS = 8, CELL = N ? 32 : 34, OX = N ? 54 : 90, OY = N ? 290 : 300;
    const feasible = (x, y) => y >= 2 && x * y >= 16;                 // truth (unknown to the search)
    const cost = (x, y) => x * (y * 10 + 20);
    const cx = (x) => OX + (x - 1) * CELL + CELL / 2, cy = (y) => OY - (y - 1) * CELL - CELL / 2;
    const cells = new Map();
    for (let x = 1; x <= COLS; x++) for (let y = 1; y <= ROWS; y++) {
      const r = el("rect", { x: cx(x) - CELL / 2 + 2, y: cy(y) - CELL / 2 + 2, width: CELL - 4, height: CELL - 4, rx: 6, fill: "#14213d", stroke: "#f4ede026" }, svg);
      cells.set(`${x},${y}`, r);
    }
    for (let x = 1; x <= COLS; x++) el("text", { x: cx(x), y: OY + 18, "text-anchor": "middle", class: "svg-small" }, svg, x);
    for (let y = 1; y <= ROWS; y++) el("text", { x: OX - 10, y: cy(y) + 4, "text-anchor": "end", class: "svg-small" }, svg, y * 2);
    el("text", { x: OX + (COLS * CELL) / 2, y: OY + 40, "text-anchor": "middle", class: "svg-small" }, svg, "replicas");
    const AX = N ? 16 : 28;
    el("text", { x: AX, y: OY - (ROWS * CELL) / 2, "text-anchor": "middle", class: "svg-small", transform: `rotate(-90 ${AX} ${OY - (ROWS * CELL) / 2})` }, svg, "cores per replica");
    const trail = el("path", { fill: "none", stroke: COLORS.cream, "stroke-width": 2, "stroke-dasharray": "4 3" }, svg);
    const cursor = el("rect", { width: CELL, height: CELL, rx: 8, fill: "none", stroke: COLORS.cream, "stroke-width": 2.5, opacity: 0 }, svg);
    // the status and legend: beside the grid on wide screens, under it on phones
    const LX = N ? 14 : OX + COLS * CELL + 22, SY = N ? 366 : 40, LY = N ? 432 : 230;
    const status = el("text", { x: LX, y: SY, class: "svg-label" }, svg);
    const status2 = el("text", { x: LX, y: SY + 20, class: "svg-small" }, svg);
    const counter = el("text", { x: LX, y: SY + 42, class: "svg-small" }, svg);
    [["meets every target", COLORS.mint], ["misses a target", COLORS.coral], ["decided without a run", "#f4ede033"]].forEach(([l, c], i) => {
      el("rect", { x: LX, y: LY + i * 22, width: 12, height: 12, rx: 3, fill: c }, svg);
      el("text", { x: LX + 20, y: LY + 10 + i * 22, class: "svg-small" }, svg, l);
    });

    // plan the walk (the same rules as S2, on a toy problem): known infeasible points prune everything
    // smaller; known feasible points prune everything bigger; the walk moves to the cheapest passing neighbour.
    const known = new Map();  // key -> "ok" | "no" | "pruned"
    const steps = [];
    const key = (p) => `${p[0]},${p[1]}`;
    const dominated = (p) => {
      for (const [k, v] of known) {
        const [x, y] = k.split(",").map(Number);
        if (v === "no" && p[0] <= x && p[1] <= y) return true;
      }
      return false;
    };
    const evaluate = (p, why) => {
      const ok = feasible(...p);
      known.set(key(p), ok ? "ok" : "no");
      const newlyPruned = [];
      for (let x = 1; x <= COLS; x++) for (let y = 1; y <= ROWS; y++) {
        const k = `${x},${y}`;
        if (known.has(k)) continue;
        if ((!ok && x <= p[0] && y <= p[1])) { known.set(k, "pruned"); newlyPruned.push(k); }
      }
      steps.push({ p, ok, why, pruned: newlyPruned, cost: cost(...p) });
      return ok;
    };
    let cur = [3, 4];
    let ok = evaluate(cur, "S1 seed from the estimator");
    while (!ok) {
      const ups = [[cur[0] + 1, cur[1]], [cur[0], cur[1] + 1]].filter((p) => p[0] <= COLS && p[1] <= ROWS).sort((a, b) => cost(...a) - cost(...b));
      cur = ups[0];
      ok = evaluate(cur, "missed: step up the cheapest size");
    }
    let best = cur;
    for (;;) {
      const moves = [[-1, 0], [0, -1], [-1, 1], [1, -1], [-1, 2], [-2, 1], [-1, 3]];
      const cands = moves.map(([dx, dy]) => [best[0] + dx, best[1] + dy])
        .filter((p) => p[0] >= 1 && p[1] >= 1 && p[0] <= COLS && p[1] <= ROWS && !known.has(key(p)) && !dominated(p) && cost(...p) < cost(...best))
        .sort((a, b) => cost(...a) - cost(...b));
      let moved = false;
      for (const p of cands) {
        if (dominated(p)) { known.set(key(p), "pruned"); continue; }
        if (evaluate(p, "try a cheaper neighbour")) { best = p; moved = true; break; }
      }
      if (!moved) break;
    }
    steps.push({ end: true, p: best, cost: cost(...best) });

    const STEP = 900;
    return {
      step(ms) {
        const n = Math.min(steps.length, Math.floor(ms / STEP) + 1);
        const shown = steps.slice(0, n);
        cells.forEach((r) => { r.setAttribute("fill", "#14213d"); r.setAttribute("stroke", "#f4ede026"); });
        let sims = 0;
        shown.forEach((s) => {
          if (s.end) return;
          sims++;
          cells.get(key(s.p)).setAttribute("fill", s.ok ? "#7fd1b9bb" : "#ff6b5bbb");
          s.pruned.forEach((k) => cells.get(k).setAttribute("fill", "#f4ede01a"));
        });
        const visited = shown.filter((s) => !s.end);
        trail.setAttribute("d", visited.map((s, i) => `${i ? "L" : "M"}${cx(s.p[0])},${cy(s.p[1])}`).join(""));
        const last = shown[shown.length - 1];
        cursor.setAttribute("opacity", 1);
        cursor.setAttribute("x", cx(last.p[0]) - CELL / 2);
        cursor.setAttribute("y", cy(last.p[1]) - CELL / 2);
        if (last.end) {
          status.textContent = `Cheapest: ${last.p[0]} × ${last.p[1] * 2} cores`;
          status2.textContent = `cost ${last.cost}; no cheaper neighbour passes`;
          cursor.setAttribute("stroke", COLORS.mint);
        } else {
          status.textContent = `${last.p[0]} replicas × ${last.p[1] * 2} cores: ${last.ok ? "meets targets" : "misses"}`;
          status2.textContent = `${last.why} (cost ${last.cost})`;
          cursor.setAttribute("stroke", COLORS.cream);
        }
        counter.textContent = `${sims} simulated of ${COLS * ROWS} designs`;
        return n >= steps.length;
      },
    };
  }

  // --- the optimizer's answer for the checkout example (how-it-works) ----------------------------------------
  function optimizerSummary() {
    const box = document.getElementById("opt-stats");
    const data = window.SIMRUN_EXAMPLES && window.SIMRUN_EXAMPLES.checkout;
    if (!box || !data) return;
    const drawn = data.drawn && data.drawn.normal && data.drawn.normal.cost ? data.drawn.normal.cost.per_month : null;
    const stat = (value, label, cls = "") => `<div class="stat ${cls}"><b>${value}</b><span>${label}</span></div>`;
    box.innerHTML = [
      stat(`$${fmt(data.best.cost_per_month)}`, "per month: the cheapest design that meets every target", "good"),
      drawn ? stat(`$${fmt(drawn)}`, "per month: the sizes first drawn in the model") : "",
      stat(`${data.evaluated} / ${fmt(data.space_size)}`, "designs looked at / possible"),
      stat(fmt(data.levels.full), "simulated in full, on every scenario"),
    ].join("");
    const table = document.getElementById("opt-relax");
    table.innerHTML = `<thead><tr><th>If you relaxed…</th><th>Saves per month</th></tr></thead><tbody>${
      data.relaxations.map((x) => `<tr><td>${x.change}</td><td class="${x.saves_per_month ? "good" : ""}">${
        x.saves_per_month ? "$" + fmt(x.saves_per_month) : x.status === "found" ? "nothing" : "nothing fits"}</td></tr>`).join("")}</tbody>`;
  }

  // --- install commands (get-started), from the published wheels ------------------------------------------------
  function installCommands() {
    const blocks = document.querySelectorAll("[data-install]");
    if (!blocks.length) return;
    const make = {
      windows: (url) => `py -m venv $HOME\\.simrun-venv\n& $HOME\\.simrun-venv\\Scripts\\pip install ${url}\n& $HOME\\.simrun-venv\\Scripts\\simrun serve --open`,
      linux: (url) => `python3 -m venv ~/.simrun-venv\n~/.simrun-venv/bin/pip install ${url}\n~/.simrun-venv/bin/simrun serve --open`,
    };
    make.macos = make.linux;
    fetch("wheels/latest.json").then((r) => r.json()).then((latest) => {
      blocks.forEach((b) => {
        const wheel = latest.wheels[b.dataset.install];
        b.textContent = wheel ? make[b.dataset.install](new URL(`wheels/${wheel}`, location.href).href) : "No wheel for this platform yet.";
      });
    }).catch(() => blocks.forEach((b) => { b.innerHTML = 'The wheels are listed on the <a href="wheels/">downloads page</a>.'; }));
  }

  window.SimrunSite = { el, rng, fmt, node, figure, HUES, COLORS };
  document.addEventListener("DOMContentLoaded", () => {
    pipeline();
    figure("event-loop", eventLoop);
    figure("service", service);
    figure("retry", retry);
    figure("paired-lanes", paired);
    figure("ci", ci);
    figure("funnel", funnel);
    figure("walk", walk);
    optimizerSummary();
    installCommands();
  });
})();
