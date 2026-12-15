// The Examples page: architecture animations and the results of each example, read from
// window.SIMRUN_EXAMPLES (tools/site_examples.py writes it from real SimRUN runs). No number here is typed in.
(() => {
  "use strict";
  const { el, fmt, COLORS } = window.SimrunSite;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const DATA = window.SIMRUN_EXAMPLES;
  const $ = (id) => document.getElementById(id);
  // Charts are drawn for the width they get: narrower (and so with larger text) on phones.
  const NARROW = window.matchMedia("(max-width: 700px)").matches;
  const VW = NARROW ? 400 : 640;
  const sized = (svg, height = 300) => { svg.setAttribute("viewBox", `0 0 ${VW} ${height}`); return svg; };

  const pct = (v, d = 1) => (v === null || v === undefined ? "–" : `${(v * 100).toFixed(v === 1 ? 0 : d)}%`);
  const ms = (v) => (v === null || v === undefined ? "–" : v >= 5000 ? `${(v / 1000).toFixed(1)} s` : `${fmt(v, v < 100 ? 1 : 0)} ms`);
  const usd = (v) => `$${fmt(v, 0)}`;
  const mean = (x) => (x && typeof x === "object" ? x.mean : x);
  const cellOf = (ex, variant, scenario = "normal") => ex.cells.find((c) => c.variant === variant && c.scenario === scenario);
  const metric = (cell, name) => mean(cell.metrics[name]);
  const phase = (cell, type, which) => {  // which: "before" | "during" | "after"
    const ps = cell.phases || [];
    const i = which === "before" ? 0 : which === "during" ? ps.findIndex((p) => p.faults.length) : ps.length - 1;
    const p = ps[i];
    return p ? { availability: mean(p.requests[type].availability), p99: mean(p.requests[type].p99_ms) } : {};
  };
  const table = (id, head, rows, bestIndex = -1) => {
    const t = $(id);
    if (!t) return;
    t.innerHTML = `<thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${
      rows.map((r, i) => `<tr class="${i === bestIndex ? "best" : ""}">${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody>`;
  };
  const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const source = (id, files) => {
    const pre = $(id);
    if (pre) pre.innerHTML = files.map(([name, text]) => `<span class="c">// ===== ${escape(name)} =====</span>\n${escape(text)}`).join("\n\n");
  };

  // --- architecture diagrams: boxes, zones, flowing requests, a marked fault ---------------------------------
  // On phones a diagram uses its `narrow` layout: the flow runs top to bottom instead of left to right.
  function arch(id, wide) {
    const svg = $(id);
    if (!svg) return;
    const nw = NARROW && wide.narrow;
    const spec = !nw ? wide : {
      zones: nw.zones || [],
      nodes: wide.nodes.map((n) => ({ ...n, ...(nw.nodes[n.id] || {}) })),
      edges: wide.edges.map((e, i) => ({ ...e, path: undefined, dx: 0, dy: 0, ...((nw.edges || {})[i] || {}) })),
    };
    if (nw) {
      svg.setAttribute("viewBox", `0 0 ${nw.size[0]} ${nw.size[1]}`);
      svg.closest(".scroll")?.classList.remove("scroll");
    }
    const at = Object.fromEntries(spec.nodes.map((n) => [n.id, n]));
    (spec.zones || []).forEach((z) => {
      el("rect", { x: z.x, y: z.y, width: z.w, height: z.h, rx: 14, fill: "#f4ede006", stroke: z.down ? "#ff6b5b88" : "#f4ede030", "stroke-dasharray": "5 5" }, svg);
      el("text", { x: z.x + 12, y: z.y + 18, class: "svg-small", fill: z.down ? COLORS.coralSoft : COLORS.muted }, svg, z.label);
    });
    spec.edges.forEach((e, i) => {
      const a = at[e.from], b = at[e.to];
      const d = e.path || `M${a.x},${a.y} L${b.x},${b.y}`;
      el("path", { d, class: `svg-edge${e.dashed ? " dashed" : ""}` }, svg);
      if (e.label && nw) {  // beside the (mostly vertical) edge
        const left = e.side === "left";
        el("text", { x: e.lx ?? (a.x + b.x) / 2 + (left ? -10 : 10), y: e.ly ?? (a.y + b.y) / 2 + 4, "text-anchor": left ? "end" : "start", class: "svg-small" }, svg, e.label);
      } else if (e.label) el("text", { x: (a.x + b.x) / 2 + (e.dx || 0), y: (a.y + b.y) / 2 + (e.dy || -8), "text-anchor": "middle", class: "svg-small" }, svg, e.label);
      if (e.flow === false) return;
      const n = e.dots || 3;
      for (let k = 0; k < n; k++) {
        const dot = el("circle", { r: 3, class: `svg-dot${e.fail ? " fail" : ""}` }, svg);
        const dur = e.dur || 2.2;
        if (reduced) { dot.setAttribute("cx", (a.x + b.x) / 2); dot.setAttribute("cy", (a.y + b.y) / 2); continue; }
        el("animateMotion", { dur: `${dur}s`, repeatCount: "indefinite", begin: `-${(k * dur) / n + i * 0.17}s`, path: d }, dot);
      }
    });
    spec.nodes.forEach((n) => {
      const w = n.w || 118, h = n.h || 46;
      for (let s = Math.min(n.stack || 1, 3) - 1; s > 0; s--) {
        el("rect", { x: n.x - w / 2 + s * 5, y: n.y - h / 2 - s * 5, width: w, height: h, rx: 10, fill: "#14213d", stroke: "#f4ede040" }, svg);
      }
      const g = el("g", { class: `svg-node ${n.cls || ""}`, transform: `translate(${n.x},${n.y})` }, svg);
      el("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: 10 }, g);
      el("text", { x: 0, y: n.sub ? -3 : 5, "text-anchor": "middle" }, g, n.label);
      if (n.sub) el("text", { x: 0, y: 13, "text-anchor": "middle", class: "svg-small" }, g, n.sub);
      if (n.fault) {
        const f = n.faultAt ? el("g", { transform: `translate(${n.faultAt[0] - n.x},${n.faultAt[1] - n.y})` }, g)
                            : el("g", { transform: `translate(0,${h / 2 + 18})` }, g);
        el("text", { x: 0, y: 4, "text-anchor": n.faultAt ? "end" : "middle", class: "svg-small", fill: COLORS.coralSoft }, f, `⚡ ${n.fault}`);
        if (!reduced) el("animate", { attributeName: "opacity", values: "1;0.35;1", dur: "1.8s", repeatCount: "indefinite" }, f);
      }
    });
  }

  // --- charts ---------------------------------------------------------------------------------------------------
  const niceMax = (v) => {
    const p = 10 ** Math.floor(Math.log10(v || 1));
    return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v);
  };
  function lineChart(id, { series, xMax, bands = [], yLabel = "" }) {
    const svg = $(id);
    if (!svg) return;
    sized(svg);
    const X0 = NARROW ? 46 : 56, X1 = VW - 16, Y0 = 250, Y1 = 22;
    const yMax = niceMax(Math.max(...series.flatMap((s) => s.points.map((p) => p[1]))) * 1.05);
    const sx = (t) => X0 + (t / xMax) * (X1 - X0), sy = (v) => Y0 - (v / yMax) * (Y0 - Y1);
    bands.forEach((b) => {
      el("rect", { x: sx(b.from), y: Y1, width: Math.max(2, sx(b.to) - sx(b.from)), height: Y0 - Y1, fill: b.color || "#ff6b5b1c" }, svg);
      el("text", { x: sx(b.from) + 4, y: Y1 + 12, class: "svg-small", fill: COLORS.coralSoft }, svg, b.label);
    });
    for (let i = 0; i <= 4; i++) {
      const v = (yMax / 4) * i;
      el("line", { x1: X0, x2: X1, y1: sy(v), y2: sy(v), class: "svg-grid" }, svg);
      el("text", { x: X0 - 8, y: sy(v) + 4, "text-anchor": "end", class: "svg-small" }, svg, fmt(v));
    }
    for (let t = 0; t <= xMax; t += NARROW ? 60 : 30) el("text", { x: sx(t), y: Y0 + 18, "text-anchor": "middle", class: "svg-small" }, svg, `${t} s`);
    if (yLabel) el("text", { x: X0, y: 12, class: "svg-small" }, svg, yLabel);
    const paths = series.map((s) => {
      const d = s.points.map((p, i) => `${i ? "L" : "M"}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join("");
      const path = el("path", { d, fill: "none", stroke: s.color, "stroke-width": s.width || 2, opacity: s.opacity || 1, "stroke-linejoin": "round" }, svg);
      el("title", {}, path, s.label);
      return path;
    });
    // draw the lines in when the chart comes into view
    if (reduced) return;
    paths.forEach((p) => { const L = p.getTotalLength(); p.style.strokeDasharray = `${L}`; p.style.strokeDashoffset = `${L}`; });
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      paths.forEach((p, i) => { p.style.transition = `stroke-dashoffset 2.6s ease ${i * 0.15}s`; p.style.strokeDashoffset = "0"; });
    }, { threshold: 0.4 });
    seen.observe(svg);
  }
  const legend = (id, series) => {
    const box = $(id);
    if (box) box.innerHTML = series.map((s) => `<span><i style="background:${s.color}"></i>${s.label}</span>`).join("");
  };
  const okPerSecond = (cell) => (cell.timeline || []).map((b) => [b.t + b.seconds / 2, b.ok / b.seconds]);
  const growBars = (svg, bars) => {  // bars: [{node, attr, to}]
    if (reduced) { bars.forEach((b) => b.node.setAttribute(b.attr, b.to)); return; }
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      const t0 = performance.now();
      const tick = (now) => {
        const k = Math.min(1, (now - t0) / 1200), ease = 1 - (1 - k) ** 3;
        bars.forEach((b) => {
          b.node.setAttribute(b.attr, b.from + (b.to - b.from) * ease);
          if (b.attr2) b.node.setAttribute(b.attr2, b.from2 + (b.to2 - b.from2) * ease);
        });
        if (k < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, { threshold: 0.4 });
    seen.observe(svg);
  };

  // --- 1 payments ---------------------------------------------------------------------------------------------
  function payments(ex) {
    const NAMES = { naive: "Today: deep queue, 2 retries", no_retries: "No retries", breaker: "Circuit breaker",
                    short_queue: "Short queue (300)", short_queue_breaker: "Short queue + breaker" };
    const COLOR = { naive: COLORS.coral, no_retries: "#9fb8ff", breaker: COLORS.amber, short_queue: COLORS.mint, short_queue_breaker: "#e7a6ff" };
    const T = "Authorize";
    const rows = ex.variants.map((v) => {
      const c = cellOf(ex, v.id);
      return { id: v.id, c, avail: metric(c, `${T}.availability`), p99: metric(c, `${T}.p99`), during: phase(c, T, "during"), after: phase(c, T, "after") };
    });
    const best = rows.reduce((a, b) => (b.avail > a.avail ? b : a));
    const naive = rows.find((r) => r.id === "naive");
    $("v-payments").innerHTML = `Cap the card network's queue. With a short queue, <b>${pct(best.during.availability)}</b> of authorizations are still approved during the brownout instead of ${pct(naive.during.availability)}, and the system is fully back afterwards: availability ${pct(naive.avail)} → <b>${pct(best.avail)}</b>, p99 after the brownout ${ms(naive.after.p99)} → <b>${ms(best.after.p99)}</b>.`;
    table("t-payments", ["Design", "Availability (whole run)", "During the brownout", "p99 (whole run)", "p99 after the brownout"],
      rows.map((r) => [NAMES[r.id], pct(r.avail), pct(r.during.availability), ms(r.p99), ms(r.after.p99)]), rows.indexOf(best));
    const series = rows.map((r) => ({ label: NAMES[r.id], color: COLOR[r.id], points: okPerSecond(r.c), width: r.id === "naive" || r === best ? 2.6 : 1.5,
                                      opacity: r.id === "naive" || r === best ? 1 : 0.75 }));
    lineChart("c-payments", { series, xMax: 180, bands: [{ from: 60, to: 90, label: "network 3x slower" }], yLabel: "APPROVED PER SECOND" });
    legend("l-payments", series);
    arch("a-payments", {
      nodes: [{ id: "m", x: 70, y: 130, label: "merchants", sub: "1,500/s" },
              { id: "g", x: 250, y: 130, label: "gateway", sub: "1 s timeout, 2 retries", stack: 3, cls: "hot", w: 140 },
              { id: "f", x: 470, y: 55, label: "fraud scoring", sub: "≈ 4 ms" },
              { id: "n", x: 470, y: 195, label: "card network", sub: "queue 4,000 · 400 threads", w: 160, fault: "3x slower at 60 s for 30 s" }],
      edges: [{ from: "m", to: "g" }, { from: "g", to: "f", label: "60 ms timeout" }, { from: "g", to: "n", fail: true, label: "Auth", dy: 22 }],
      narrow: { size: [340, 320], nodes: { m: { x: 170, y: 36 }, g: { x: 170, y: 136, w: 156 }, f: { x: 72, y: 256, w: 124 }, n: { x: 236, y: 256, w: 196 } },
                edges: { 1: { side: "left" } } },
    });
    source("src-payments", Object.entries(ex.model));
    return `Short queue: ${pct(best.avail)} available vs ${pct(naive.avail)}`;
  }

  // --- 2 ledger -------------------------------------------------------------------------------------------------
  function ledger(ex) {
    const NAMES = { async: "Asynchronous replication", sync1: "Confirm after one follower (sync 1)" };
    const T = "Transfer";
    const rows = ex.variants.map((v) => {
      const c = cellOf(ex, v.id);
      const check = (c.checks || []).find((k) => k.metric === "lost_writes") || {};
      return { id: v.id, c, lost: check.observed || [], held: check.held, runs: check.runs, p99: metric(c, `${T}.p99`),
               during: phase(c, T, "during"), data: (c.data || [])[0] || {} };
    });
    const a = rows.find((r) => r.id === "async"), s = rows.find((r) => r.id === "sync1");
    const range = (xs) => (Math.min(...xs) === Math.max(...xs) ? fmt(xs[0]) : `${fmt(Math.min(...xs))} to ${fmt(Math.max(...xs))}`);
    $("v-ledger").innerHTML = `Asynchronous replication lost <b>${range(a.lost)}</b> confirmed transfers in each of ${a.runs} runs. Confirming after one follower lost <b>none</b>, for ${ms(s.p99 - a.p99)} more at p99 (${ms(a.p99)} → ${ms(s.p99)}).`;
    table("t-ledger", ["Design", "Confirmed writes lost (each run)", "check lost_writes == 0", "p99", "Availability during the outage"],
      rows.map((r) => [NAMES[r.id], r.lost.map((x) => fmt(x)).join(", "), r.held ? '<span class="good">holds</span>' : `<span class="bad">fails in ${r.runs} of ${r.runs}</span>`,
                       ms(r.p99), pct(r.during.availability)]), rows.indexOf(s));
    // bars: lost writes per replication
    const svg = $("c-ledger");
    sized(svg);
    const X0 = NARROW ? 40 : 56, X1 = VW - 16, Y0 = 250, Y1 = 30;
    const yMax = niceMax(Math.max(...a.lost) * 1.15);
    const sy = (v) => Y0 - (v / yMax) * (Y0 - Y1);
    for (let i = 0; i <= 4; i++) {
      const v = (yMax / 4) * i;
      el("line", { x1: X0, x2: X1, y1: sy(v), y2: sy(v), class: "svg-grid" }, svg);
      el("text", { x: X0 - 8, y: sy(v) + 4, "text-anchor": "end", class: "svg-small" }, svg, fmt(v));
    }
    const groups = a.lost.length, gw = (X1 - X0) / groups, bars = [];
    a.lost.forEach((_, i) => {
      const gx = X0 + i * gw;
      el("text", { x: gx + gw / 2, y: Y0 + 20, "text-anchor": "middle", class: "svg-small" }, svg, NARROW ? `run ${i + 1}` : `replication ${i + 1}`);
      [[a, COLORS.coral, -1], [s, COLORS.mint, 1]].forEach(([r, color, side]) => {
        const v = r.lost[i] || 0, bw = NARROW ? 34 : 46, x = gx + gw / 2 + (side < 0 ? -bw - 6 : 6);
        const bar = el("rect", { x, width: bw, y: Y0, height: 0, rx: 4, fill: color }, svg);
        el("text", { x: x + bw / 2, y: sy(v) - 8, "text-anchor": "middle", class: "svg-label" }, svg, fmt(v));
        bars.push({ node: bar, attr: "y", from: Y0, to: sy(v), attr2: "height", from2: 0, to2: Math.max(v ? 0 : 2, Y0 - sy(v)) });
      });
    });
    const LX = NARROW ? 40 : 380, LX2 = NARROW ? 170 : 490;
    el("rect", { x: LX, y: 6, width: 10, height: 10, rx: 2, fill: COLORS.coral }, svg);
    el("text", { x: LX + 16, y: 15, class: "svg-small" }, svg, "asynchronous");
    el("rect", { x: LX2, y: 6, width: 10, height: 10, rx: 2, fill: COLORS.mint }, svg);
    el("text", { x: LX2 + 16, y: 15, class: "svg-small" }, svg, NARROW ? "sync 1" : "sync to one follower");
    growBars(svg, bars);
    arch("a-ledger", {
      zones: [{ x: 300, y: 8, w: 330, h: 74, label: "eu-1a", down: true }, { x: 300, y: 94, w: 330, h: 74, label: "eu-1b" }, { x: 300, y: 180, w: 330, h: 74, label: "eu-1c" }],
      nodes: [{ id: "c", x: 60, y: 131, label: "clients", sub: "2,000/s", w: 96 },
              { id: "t", x: 190, y: 131, label: "transfers", sub: "3 replicas", stack: 3, w: 110 },
              { id: "l", x: 470, y: 48, label: "ledger leader", sub: "writes here", cls: "hot", w: 140, fault: "zone down 60 s" },
              { id: "f1", x: 470, y: 134, label: "follower", sub: "takes over after 15 s", w: 150 },
              { id: "f2", x: 470, y: 220, label: "follower", w: 140 }],
      edges: [{ from: "c", to: "t" }, { from: "t", to: "l", label: "write" },
              { from: "l", to: "f1", dashed: true, path: "M560,48 C600,70 600,112 545,134", dots: 2, dur: 1.6 },
              { from: "l", to: "f2", dashed: true, path: "M560,48 C640,90 640,190 540,220", dots: 2, dur: 2 }],
      narrow: { size: [340, 376],
                zones: [{ x: 8, y: 80, w: 324, h: 90, label: "eu-1a", down: true }, { x: 8, y: 178, w: 324, h: 90, label: "eu-1b" }, { x: 8, y: 276, w: 324, h: 90, label: "eu-1c" }],
                nodes: { c: { x: 70, y: 36 }, t: { x: 250, y: 36, w: 120 }, l: { x: 170, y: 135, faultAt: [322, 98] }, f1: { x: 170, y: 233 }, f2: { x: 170, y: 321 } },
                edges: { 1: { side: "left", lx: 204, ly: 70 }, 2: { path: "M245,135 C290,160 290,210 245,233" }, 3: { path: "M240,135 C318,190 318,290 240,321" } } },
    });
    source("src-ledger", Object.entries(ex.model));
    return `Async loses ${range(a.lost)} writes per failover; sync 1 loses none`;
  }

  // --- 3 flash sale -----------------------------------------------------------------------------------------------
  function flash(ex) {
    const NAMES = { today: "Today: 20k-page cache, 16 vCPU", bigger_db: "48-vCPU database", bigger_cache: "250k-page cache" };
    const COLOR = { today: COLORS.coral, bigger_db: COLORS.amber, bigger_cache: COLORS.mint };
    const T = "View";
    const rows = ex.variants.map((v) => {
      const n = cellOf(ex, v.id, "normal"), r = cellOf(ex, v.id, "cache_restart");
      return { id: v.id, n, r, cost: n.cost_per_month, avail: metric(n, `${T}.availability`), p99: metric(n, `${T}.p99`),
               rAvail: metric(r, `${T}.availability`), rAfter: phase(r, T, "after"), hit: ((n.maps || [])[0] || {}).hit_ratio };
    });
    const today = rows.find((r) => r.id === "today"), cache = rows.find((r) => r.id === "bigger_cache"), db = rows.find((r) => r.id === "bigger_db");
    $("v-flash").innerHTML = `The bigger cache carries the sale for <b>${usd(cache.cost - today.cost)}/month</b> more (p99 ${ms(cache.p99)}), but after a cache restart only <b>${pct(cache.rAfter.availability)}</b> of views succeed for the rest of the sale. Only the bigger database rides out both, for ${usd(db.cost - today.cost)}/month more.`;
    table("t-flash", ["Design", "Cost / month", "Sale: availability", "Sale: p99", "Cache hit ratio", "With a cache restart", "After the restart"],
      rows.map((r) => [NAMES[r.id], usd(r.cost), pct(r.avail), ms(r.p99), pct(r.hit, 0), pct(r.rAvail), pct(r.rAfter.availability)]), rows.indexOf(db));
    const series = rows.map((r) => ({ label: NAMES[r.id], color: COLOR[r.id], points: okPerSecond(r.r), width: 2.2 }));
    lineChart("c-flash", { series, xMax: 150, bands: [{ from: 60, to: 150, label: "sale: +6,000/s", color: "#f2c66d10" }, { from: 100, to: 102, label: "", color: "#ff6b5b66" }],
                           yLabel: "VIEWS SERVED PER SECOND" });
    legend("l-flash", series);
    arch("a-flash", {
      nodes: [{ id: "s", x: 70, y: 130, label: "shoppers", sub: "2,000/s, then 8,000/s", w: 130 },
              { id: "a", x: 250, y: 130, label: "api", stack: 3 },
              { id: "c", x: 460, y: 55, label: "cache (LRU)", sub: "pages, Zipf popularity", cls: "hot", w: 150, fault: "restart at 100 s" },
              { id: "d", x: 460, y: 205, label: "postgres", sub: "pool 64", w: 130 }],
      edges: [{ from: "s", to: "a" }, { from: "a", to: "c", label: "get" }, { from: "a", to: "d", label: "on a miss", dy: 22, dots: 2 }],
      narrow: { size: [340, 316], nodes: { s: { x: 170, y: 36, w: 176 }, a: { x: 170, y: 136 }, c: { x: 86, y: 256 }, d: { x: 254, y: 256 } },
                edges: { 1: { side: "left" } } },
    });
    source("src-flash", Object.entries(ex.model));
    return `Bigger cache: +${usd(cache.cost - today.cost)}/month, until the cache restarts`;
  }

  // --- 4 dispatch ---------------------------------------------------------------------------------------------------
  function dispatch(ex) {
    const NAMES = { today: "8 partitions, 8 dispatchers", more_dispatchers: "8 partitions, 24 dispatchers",
                    more_partitions: "32 partitions, 8 dispatchers", both: "32 partitions, 24 dispatchers" };
    const rows = ex.variants.map((v) => {
      const c = cellOf(ex, v.id), s = (c.subscriptions || [])[0] || {};
      return { id: v.id, c, s, place: metric(c, "Place.p99") };
    });
    const today = rows.find((r) => r.id === "today"), both = rows.find((r) => r.id === "both");
    $("v-dispatch").innerHTML = `Neither more dispatchers nor more partitions alone moves the backlog (${fmt(today.s.backlog)} orders still waiting). <b>Both together</b> clear it: ${fmt(both.s.backlog)} waiting, and the order-to-dispatch p99 drops from ${ms(today.s.end_to_end_p99_ms)} to <b>${ms(both.s.end_to_end_p99_ms)}</b>.`;
    table("t-dispatch", ["Design", "Orders published", "Dispatched", "Waiting at the end", "Order to dispatch, p99", "Place order, p99"],
      rows.map((r) => [NAMES[r.id], fmt(r.s.published), fmt(r.s.acked), fmt(r.s.backlog), ms(r.s.end_to_end_p99_ms), ms(r.place)]), rows.indexOf(both));
    const svg = $("c-dispatch");
    sized(svg);
    const X0 = NARROW ? 118 : 190, X1 = VW - (NARROW ? 84 : 100), max = Math.max(...rows.map((r) => r.s.published));
    const bars = [];
    rows.forEach((r, i) => {
      const y = 30 + i * 62;
      el("text", { x: X0 - 12, y: y + 20, "text-anchor": "end", class: "svg-label" }, svg, NAMES[r.id].split(", ")[0]);
      el("text", { x: X0 - 12, y: y + 36, "text-anchor": "end", class: "svg-small" }, svg, NAMES[r.id].split(", ")[1]);
      const wa = ((r.s.acked || 0) / max) * (X1 - X0), wb = ((r.s.backlog || 0) / max) * (X1 - X0);
      const a = el("rect", { x: X0, y, width: 0, height: 40, rx: 4, fill: COLORS.mint }, svg);
      const b = el("rect", { x: X0, y, width: 0, height: 40, rx: 4, fill: COLORS.coral }, svg);
      bars.push({ node: a, attr: "width", from: 0, to: wa });
      bars.push({ node: b, attr: "x", from: X0, to: X0 + wa, attr2: "width", from2: 0, to2: wb });
      el("text", { x: X1 + 6, y: y + 25, class: "svg-small" }, svg, `p99 ${ms(r.s.end_to_end_p99_ms)}`);
    });
    growBars(svg, bars);
    arch("a-dispatch", {
      nodes: [{ id: "a", x: 66, y: 130, label: "order api", sub: "120/s, 360/s at dinner", w: 120 },
              { id: "t", x: 236, y: 130, label: "orders topic", sub: "keyed by restaurant", cls: "hot", w: 140, stack: 3 },
              { id: "d", x: 420, y: 130, label: "dispatchers", sub: "one order at a time", stack: 3, w: 130 },
              { id: "e", x: 580, y: 130, label: "routing", sub: "delivery times", w: 104 }],
      edges: [{ from: "a", to: "t", label: "publish" }, { from: "t", to: "d", label: "ordered" }, { from: "d", to: "e", label: "call" }],
      narrow: { size: [340, 372], nodes: { a: { x: 150, y: 36, w: 176 }, t: { x: 150, y: 136, w: 170 }, d: { x: 150, y: 236, w: 160 }, e: { x: 150, y: 336, w: 120 } } },
    });
    source("src-dispatch", Object.entries(ex.model));
    return `Backlog ${fmt(today.s.backlog)} → ${fmt(both.s.backlog)} only with both`;
  }

  // --- 5 checkout (the optimizer) --------------------------------------------------------------------------------------
  function checkout(c) {
    const drawnCost = c.drawn.normal.cost.per_month;
    const genes = c.best.genes;
    const DEFAULTS = Object.fromEntries([...c.model.matchAll(/^param (\w+): int = (\d+)/gm)].map((m) => [m[1], m[2]]));
    const LABEL = { api_replicas: "Storefront replicas", api_cores: "Storefront cores", inventory_replicas: "Inventory replicas",
                    inventory_cores: "Inventory cores", orders_cores: "Orders database cores" };
    const short = (g) => `storefront ${g.api_replicas} × ${g.api_cores} cores, inventory ${g.inventory_replicas} × ${g.inventory_cores}, orders 2 × ${g.orders_cores}`;
    $("v-checkout").innerHTML = `<b>${usd(c.best.cost_per_month)}/month</b> against ${usd(drawnCost)} for the sizes first drawn: ${short(genes)}. Found after simulating ${c.levels.full} of ${fmt(c.space_size)} possible designs in full.`;
    const stat = (value, label, cls = "") => `<div class="stat ${cls}"><b>${value}</b><span>${label}</span></div>`;
    $("s-checkout").innerHTML = [
      stat(usd(c.best.cost_per_month), "per month, the cheapest design meeting every target", "good"),
      stat(usd(drawnCost), "per month, the sizes first drawn in the model"),
      stat(`${c.levels.pruned_by.L0 + c.levels.pruned_by.L1}`, "candidates ruled out by price or queueing theory, without a run"),
      stat(`${c.levels.full}`, `simulated in full; ${c.counts.feasible} met every target`),
    ].join("");
    table("t-checkout-sizes", ["Size", "Searched", "First draft", "Optimizer"], Object.entries(c.spec.search).map(([k, g]) => [
      LABEL[k] || k, g.range ? `${g.range[0]} to ${g.range[1]}` : g.values.join(", "), DEFAULTS[k] || "–", `<b>${genes[k]}</b>`]));
    const scen = { normal: "Normal evening", black_friday: "Black Friday (5x)", zone_loss: "Zone use1-a lost for 60 s" };
    table("t-checkout-confirm", ["Scenario", "Availability", "p99", "Replications"], c.confirmed.map((x) => [
      scen[x.scenario] || x.scenario, pct(mean(x.metrics["Checkout.availability"]), 2), ms(mean(x.metrics["Checkout.p99"])), x.replications]));
    const cand = (label) => label.replace(/^checkout:/, "").replace(/api_replicas=(\d+),api_cores=(\d+),inventory_replicas=(\d+),inventory_cores=(\d+),orders_cores=(\d+)/,
      "storefront $1×$2, inventory $3×$4, orders 2×$5");
    table("t-checkout-top", ["Design", "Cost / month", "Verdict"], c.top.slice(0, 6).map((t) => [cand(t.label), usd(t.cost_per_month),
      t.status === "feasible" ? '<span class="good">meets every target</span>' : `<span class="bad">${t.status}${t.pruned ? ` (${t.level})` : ""}</span>`]), 0);
    table("t-checkout-relax", ["If you relaxed…", "Saves / month"], c.relaxations.map((x) => [
      x.change.replace(/^Checkout\./, "Checkout "), x.saves_per_month ? `<b class="good">${usd(x.saves_per_month)}</b>` : x.status === "found" ? "nothing" : "nothing fits"]));
    arch("a-checkout", {
      zones: [{ x: 150, y: 8, w: 330, h: 244, label: "zones use1-a and use1-b" }],
      nodes: [{ id: "s", x: 66, y: 130, label: "shoppers", sub: "500/s, 2,500/s", w: 112 },
              { id: "f", x: 230, y: 130, label: "storefront", sub: "replicas × cores", stack: 3, cls: "hot", w: 128 },
              { id: "i", x: 400, y: 66, label: "inventory", sub: "1 retry", stack: 3, w: 116 },
              { id: "o", x: 400, y: 200, label: "orders db", sub: "2 replicas", stack: 2, w: 116 },
              { id: "p", x: 568, y: 130, label: "payments", sub: "external, ≈ 270 ms p99", w: 130 }],
      edges: [{ from: "s", to: "f" }, { from: "f", to: "i", label: "Reserve" }, { from: "f", to: "p", label: "Charge", dy: -10, dur: 3 },
              { from: "f", to: "o", label: "Write", dy: 24 }],
      narrow: { size: [340, 380], zones: [{ x: 8, y: 80, w: 324, h: 206, label: "zones use1-a and use1-b" }],
                nodes: { s: { x: 170, y: 36, w: 140 }, f: { x: 170, y: 140, w: 140 }, i: { x: 84, y: 244, w: 130 }, o: { x: 256, y: 244, w: 130 }, p: { x: 170, y: 340, w: 180 } },
                edges: { 1: { side: "left" }, 2: { lx: 178, ly: 304 } } },
    });
    source("src-checkout", [["checkout.sim", c.model], ["checkout_optimize.json", JSON.stringify(c.spec, null, 2)]]);
    return `${usd(c.best.cost_per_month)}/month, ${usd(drawnCost - c.best.cost_per_month)} less than the first draft`;
  }

  document.addEventListener("DOMContentLoaded", () => {
    if (!DATA) return;
    const teasers = {
      payments: payments(DATA.examples.payments),
      ledger: ledger(DATA.examples.ledger),
      flash_sale: flash(DATA.examples.flash_sale),
      dispatch: dispatch(DATA.examples.dispatch),
      checkout: checkout(DATA.checkout),
    };
    document.querySelectorAll("[data-teaser]").forEach((n) => { n.textContent = `${teasers[n.dataset.teaser]} →`; });
  });
})();
