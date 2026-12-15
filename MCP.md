---
title: "MCP Layer"
---
{% raw %}
# MCP Layer

Status: v0.4 (2026-11-23). Built in M4 as `simrun.mcp`, a dependency-free stdio server (DESIGN D20); see §7 for what differs from the design below.

Connect an MCP client to it. With Claude Code, from the repository root (`PYTHONPATH` must be absolute: the client starts the server later, from elsewhere; with the wheel installed, drop `-e …`):

```powershell
claude mcp add simrun -e PYTHONPATH=$PWD/python -- C:/msys64/mingw64/bin/python3.exe -m simrun mcp
```

`simrun mcp` starts an MCP server (stdio by default, `--http :8723` for streamable HTTP). It's a thin adapter over the **operations API** (`simrun.ops`, DESIGN D14). The CLI (`--json`) and the future HTTP API return the **same schemas**, so anything an agent can do over MCP, a script can do with the CLI, and vice versa.

The server owns a **workspace** (`.simrun/`) that stores IR and run bundles by hash ([OUTPUTS.md](OUTPUTS.html) §2).

## 1. Design rules for agent-facing tools

1. **Few, composable tools** (8).
2. **Bounded output.** Default budget about 2 KB per response; `limit`/`detail` parameters for more. Raw traces never go over MCP in bulk.
3. **Stable IDs.** `model_id`, `run_id`, `experiment_id` and finding IDs (`r_3f9a/F1`) are content-addressed and citable. Repeating a call is free.
4. **Errors are data.** Compile and runtime errors come back as structured `diagnostics` / `error` with `isError: false`, so the agent fixes them. `isError: true` only for server faults.
5. **Explain, don't just report.** Results carry evidence-linked `findings`, `validity` checks and SLO verdicts.
6. **Uncertainty included.** Headline numbers come with CIs; `inconclusive` is a normal answer.

## 2. Tools

### `simrun_check`
Compile without running. Returns what the compiler understood.
```json
in:  { "source"?: "…", "files"?: {"name.sim": "…"}, "ir"?: {…}, "scenario"?: "peak" }
out: { "ok": true, "model_id": "m_7c1e…", "warnings": [ … ],
       "echo": { "topology": {…graph…}, "topology_mermaid": "flowchart LR …",
                 "flows": {"Checkout": "sequenceDiagram …"}, "params": [ … ], "scenario": "peak" },
       "assumptions": [ {"what": "db.Query service time", "value": "lognormal(4ms, 0.5)", "origin": "profile postgres@1", "source": "…"} ],
       "estimate": { "services": [{"name": "db", "rho": 0.82, "wait_mean": "11ms"}],
                     "requests": [{"type": "Checkout", "latency_mean": "19ms"}], "valid": true } }
  or { "ok": false, "diagnostics": [ …COMPILER.md §8… ] }
```
`ir` accepts IR from other front-ends; it is validated the same way. The analytic estimate is part of `check`, so there's no separate MCP tool for it (the CLI has `simrun estimate`).

### `simrun_run`
Run one model under one scenario, with replications.
```json
in:  { "source"? | "model_id"? | "ir"?, "scenario"?: "az_loss", "params"?: {"db_cores": 8},
       "seed"?: 0, "replications"?: "auto" | 1..20, "horizon"?: "60s",
       "trace"?: "off|summary|requests|events", "sample"?: 0.01 }
out: summary.json, abridged to the budget (OUTPUTS.md §3):
     { "run_id", "status", "replications", "warmup", "validity", "slos", "requests", "entities",
       "cost", "findings", "views": [ "simrun://runs/r_…/views/timeline", … ],
       "report": "simrun://runs/r_…/report.html" }
```

### `simrun_experiment`
Variants × scenarios × seeds → scorecard. Covers parameter sweeps and A/B comparisons (REVIEW §3.6).

**As built** (differs from the design sketch below): `variants` is a list, `[{"id": "A", "file": "a.sim"}, {"id": "B", "source": "<.sim text>", "overrides": {"DB_VCPUS": "8"}}]`; `model_id` is not accepted, and grids need an experiment file. A latency verdict is `not comparable` (with a `note`) when the two cells' availability differs by more than a point and one is below 99%: latency counts successful requests only.

```json
in:  { "file"?: "experiment.sim" | "spec"?: {
         "variants": {"A": {"model_id": "m_…"}, "B": {"source": "…"}, "C": {"model_id": "m_…", "params": {…}}}
                   | {"grid": {"RATE": ["500/s", "1000/s", "1500/s"], "db_cores": [4, 8]}, "of": "m_…"},
         "scenarios": ["normal", "peak", "az_loss"],
         "metrics": ["Checkout.p99", "Checkout.availability", "cost.per_hour"],
         "seeds": "auto", "sensitivity"?: 0.2, "baseline"?: "A" } }
out: { "experiment_id": "x_…",
       "scorecard": [{"variant": "C", "scenario": "peak", "Checkout.p99": {"value": "31ms", "ci": ["29ms", "34ms"]},
                      "slos": {"pass": 3, "fail": 0, "inconclusive": 0}, "run_id": "r_…"}, …],
       "deltas": [{"variant": "C", "vs": "A", "scenario": "peak", "metric": "Checkout.p99",
                   "delta": "-92%", "ci": ["-93%", "-91%"], "verdict": "better"}],
       "knees"?: [{"metric": "Checkout.p99", "param": "RATE", "at": "1250/s"}],
       "sensitivity"?: [{"assumption": "db.Query service time", "effect_on": "Checkout.p99", "swing": "±38%"}],
       "findings": [ … ], "report": "simrun://experiments/x_…/report.html" }
```
Cells the estimator marks as clearly saturated are run with a short horizon and flagged instead of fully simulated (REVIEW §3.8).

**Undecided variants.** When a variant's only problems are `uncertain` verdicts, the recommendation's `next_step` asks for more seeds. If an uncertain SLO judges a request type with fewer than 1,000 ended requests per run, the cell's row carries `sparse_requests` (`{"RideRequest": 190}`) and `next_step` adds that lengthening the horizon (and a fault's window, for a failure scenario) settles it faster than seeds, which narrow an interval only with their square root.

### `simrun_optimize`
Offline design search (no LLM; OPTIMIZE.md): the cheapest setting of a model's params/consts (and choice between variant models) meeting every SLO, check and budget in every scenario, confirmed on fresh seeds.

```json
in:  { "file"?: "spec.json" | "spec"?: {
         "variants": {"replicas": "read_replicas.sim", "inline": {"source": "<.sim text>"}},
         "search": {"api_replicas": {"role": "capacity", "range": [2, 8]},
                    "call_timeout": {"role": "policy", "values": ["50ms", "100ms", "200ms"]}},
         "scenarios": ["normal", "peak"], "time_share"?: {"peak": 0.1},
         "constraints"?: {"budget_per_month": 1500}, "margin"?: 0.1, "seeds"?: 3, "evaluations"?: 200,
         "limits"?: {"Checkout.p99": "150ms"},
         "objective"?: {"frontier": {"metric": "Checkout.p99", "at": ["100ms", "150ms", "200ms"]}},
         "relaxations"?: true },
       "budget_seconds"?: 120 }
out: { "status": "found | unconfirmed | none_feasible | frontier", "optimization_id": "o_…",
       "best"?: {"variant", "label", "overrides", "cost_per_month"}, "experiment_id"?: "x_…",
       "relaxations"?: [{"change": "Checkout.p99 100 ms → 125 ms", "status", "design", "cost_per_month",
                         "saves_per_month", "makes_it_fit"}], "binding"?: [...],
       "frontier"?: [{"limit": "150 ms", "status", "design", "cost_per_month"}],
       "search": {"method", "space_size", "simulated_in_full", "counts"}, "warnings", "next_step"?,
       "report": "simrun://optimizations/o_…/report", "result": "simrun://optimizations/o_…/result" }
```
`limits` and frontier points are judged, not simulated: the runs are unchanged and reused, only verdicts move. A solve with changed limits is confirmed on the models' own seeds against those limits, not by a selection experiment (which only knows the models' targets), so it has no `experiment_id`. Resources: `simrun://optimizations/<id>/{result,report,evaluations,shortlist}`.

### `simrun_query`
Typed, bounded queries for common questions (implemented on the SQL views).
```json
in:  { "run_id": "r_…", "query": {
         "metric": "latency|throughput|util|queue_len|outcomes|amplification|cost|custom:<name>",
         "of": "Checkout | db | db[1] | api->db | zone:us-east-1a",
         "stat"?: ["p50", "p99", "mean", "count"], "window"?: "1s", "from"?: "15s", "to"?: "30s",
         "group_by"?: "instance|outcome|attempt|phase" }, "limit": 200 }
```
Special forms: `{"explain": "slowest", "type": "Checkout", "n": 3}` (per-hop critical path), `{"request": 18233}` (causal history of one request), `{"events": {"from": "20s", "to": "20.01s"}}` (raw events, capped), `{"state_at": "30s"}` (state dump, VM.md §8).

### `simrun_sql`
Read-only SQL (DuckDB) over a run's or experiment's tables and views (`metrics`, `requests`, `spans`, `events`, `v_request_latency`, `v_hop_breakdown`, `v_queue_timeline`, `v_phase_metrics`, …).
```json
in:  { "run_id" | "experiment_id", "sql": "SELECT …", "limit": 200 }
out: { "columns": [...], "rows": [...], "truncated": false }
```
Sandbox: the run's files are attached first, then external access is disabled and the configuration locked. Statement timeout 5 s.

### `simrun_view`
One view in the requested form ([OUTPUTS.md](OUTPUTS.html) §5).
```json
in:  { "run_id" | "experiment_id", "view": "topology|flow|timeline|latency_cdf|breakdown|waterfall|sweep|scorecard|pareto|tornado",
       "args"?: {"type": "Checkout"}, "format": "mermaid|vegalite|table|series|svg|png" }
```
Text forms (`mermaid`, `table`, `series`) are the default for agents; `svg`/`png` for agents with vision or for passing on to humans.

### `simrun_inspect`
Read-only look at a model: IR listing, handler segments, expanded topology, the assumptions ledger, a diff between two models (`{"diff": ["m_a", "m_b"]}`).

### `simrun_sketch`
```
in:  { "sketch": {…simrun.sketch/1…}, "scenario"?: "peak", "run"?: false, "replications"?: 1, "detail"?: "brief" }
out: { "status": "ok|invalid", "problems"?: [{"message", "node"?, "edge"?}], "source", "source_map", "components",
       "diagnostics": [{…, "at": "api"}], "estimate": {"cost_per_month", "nodes": {"api": {"utilization", …}}},
       "run"?: {"run_id", "status", "summary", "nodes": {"api": {"utilization", "cost_per_month", "findings"}}} }
```
Compiles an architecture drawn from abstract boxes and arrows (the sandbox's document) to a `.sim` model, checks
it, and optionally runs one scenario; everything comes back per box. [SANDBOX.md](SANDBOX.html) explains the
document and how a drawing is read; templates are `simrun://examples/sketches/…`, the schema `simrun://schemas/sketch`,
ready-made parts `simrun://sketch/catalog` (name one on a box with `"preset": "postgres_4vcpu"`) and the kinds with every
setting `simrun://sketch/palette`.

### `simrun_runs`
List recent models, runs and experiments; `label`, `pin`, `delete`.

## 3. Resources

| URI | Content |
|---|---|
| `simrun://docs/quickstart` | One page: the 5 most common patterns + the agent workflow |
| `simrun://docs/language` | LANGUAGE.md (compact) |
| `simrun://docs/semantics` | SEMANTICS.md |
| `simrun://examples/{name}` | `mm1`, `three-tier`, `retry-storm`, `quorum-write`, `cache-aside`, `multi-zone`, `kafka-consumers` (as built: every file in `examples/`, e.g. `cache-lru`, `order-pipeline`, `autoscale`, and `experiments/<name>`) |
| `simrun://errors/{code}` | Explanation + wrong/right example |
| `simrun://schemas/{ir,summary,scorecard}` | JSON Schemas |
| `simrun://stdlib/{profile}` | Profile sources with their `@source` notes |
| `simrun://runs/{run_id}/{summary,report.html,views/…}` | Run bundle parts |
| `simrun://experiments/{id}/{scorecard,report.html}` | Experiment parts |

Where the host supports MCP Apps (interactive UI resources), `report.html` is offered as an embedded interactive view, so a human in the chat sees the same dashboard the agent's numbers come from.

### Components, interfaces and the catalog (M6)

Models may use `import "catalog"` (ready-made priced profiles; the source is
`simrun://stdlib/catalog`, the sandbox's list `simrun://sketch/catalog`), profile inheritance and
traits, components placed many times, and interfaces with ports (LANGUAGE §15, §21, §22). The echo
from `simrun_check` lists `components` and `interfaces`, and each service's `scope`, `definition`,
`implements`, `uses`, `profiles` and `args`. `simrun_sketch` takes `components` and boxes of kind
`component` and `port`, and returns results per placed copy and per box inside it (`eu.db`). The
`design_system` prompt suggests them for repeated parts and swappable dependencies, and design
documents draw each placed copy as a frame.

## 4. Prompts

- `design_system`: input is a free-text requirement. Walks the agent through: quickstart → draft model + SLOs + scenarios → `check` (read the echo!) → `run` → alternatives → `experiment` → ADR citing finding IDs.
- `investigate_run`: given a run_id, a structured bottleneck/tail/fault investigation using `query`, `view` and `sql`.
- `review_design`: given an existing model, find its weakest scenario and assumption (sensitivity) and propose changes.

## 5. Example agent session

```
agent: simrun_check(src)                    → E0201 no channel api→cache. help: add a link or place both in zones
agent: simrun_check(fixed)                  → ok. echo flow: users→api→cache→(miss)→db. W0602 db rho≈0.97
agent: simrun_run(model, scenario "peak")   → Checkout p99 410ms ±22 (SLO fail). F1 bottleneck db 98%
agent: simrun_experiment(A,B,C × normal,peak,az_loss)
                                            → C passes 3/3 SLOs at $2.31/h; B fails az_loss (F4: replicas share a zone)
agent: simrun_view(x_…, "scorecard", "table") → pasted into the design doc
agent: "Recommend C (x_91c, F1, F4). Biggest assumption: cache hit ratio (sensitivity ±38% on p99)."
```

## 7. As built (M4)

| Design | Built | Why / when |
|---|---|---|
| Official `mcp` SDK, streamable HTTP | Own stdio server (JSON-RPC 2.0, newline-delimited; `initialize`, `ping`, `tools/*`, `resources/*` incl. templates, `prompts/*`, batches); no HTTP yet | D20 |
| 8 tools | 13: `simrun_optimize` (offline design search: the cheapest param setting meeting every SLO and budget, with relaxations and frontiers; O5), `simrun_sketch` (a drawn sketch → `.sim`, checked, optionally run, results per box; SANDBOX.md), `simrun_fuzz` (random fault schedules against a model's `check`s and `assert`s; the first violation shrunk to a minimal `fault { … }` block with a seed and a traced run). The design flow adds `simrun_intake` (a brief → questions to ask, defaults to confirm, or ready with the derived load, scenarios, `.sim` snippets and an experiment spec fragment; stored as `b_…`. Besides the load, budget and targets, the brief takes `consistency`, `durability`, `sensitive_data`, sizes and retention, free `notes` (shown in the document's brief), and `extra_workloads`: load that doesn't follow the users, e.g. `[{"name": "driver location updates", "request": "LocationUpdate", "peak_requests_per_second": "12.5k", "p99_ms": 200}]`, each with an average or peak rate, an optional `peak_factor` (default: the brief's) and its own `p99_ms`/`availability`; they're added to the derived load (`by_workload`) and get their own workload, peak constant and SLO snippets, but not the storage and egress arithmetic) and `simrun_design` (the final design document of an experiment's recommendation or of runs of one model, with an optional short `title`: `design.html` for the person, a one-screen `markdown` summary to show in chat and `design.json`; `simrun://designs/d_…` is the summary; OUTPUTS §8, AGENTS.md §5). Since M5: `simrun_check`, `simrun_inspect`, `simrun_run` (`params` of a `.sim` model are compiled in, so they also reach profile arguments, replicas and capacities; the effective values are in the run's `meta` table), `simrun_query`, `simrun_sql`, `simrun_view`, `simrun_runs`, `simrun_experiment` (`file`, or a `spec` whose variants give `file` or inline `source`; returns a brief scorecard: cells, verdicts, knees, sensitivity; `detail: "full"` for everything; the report and ADR as `simrun://experiments/<id>/{scorecard,report,adr}`) | Grid specs (`{"grid": …, "of": …}`) only through experiment files for now |
| `simrun_run` returns `status: "running"` after 30 s | Waits up to `budget_seconds` (default 120); over budget the worker is killed and the result is `status: "error"` with `OPS0001` | Background runs later; bundles already make repeats free |
| `simrun_query` typed metric queries (`metric`, `of`, `stat`, `explain`) | One summary section per call (`findings`, `slos`, `phases`, …); anything finer through `simrun_sql` | The SQL tables cover the typed queries' data; typed forms follow per-hop spans |
| `simrun_sql` on DuckDB | SQLite, read-only file + authorizer (SELECT only) + 5 s progress limit + row cap | D12 |
| `simrun_view` formats mermaid / vegalite / table / series / svg / png | `report` (Markdown), `summary`, `topology` and `flows` (Mermaid), `timeline` / `latency` / `utilization` (SVG or Vega-Lite) | PNG needs a rasterizer |
| Model input `source` / `files` / `ir` / `model_id` | `source` (inline .sim), `file` (path), `ir` (object); inline models are stored in the workspace by hash | `files` (imports) with `import` support |
| Durations | Strings (`"60s"`, `"250ms"`) or seconds; converted to the model's ticks | — |
| Resources | `simrun://docs/<name>` (all docs, incl. `quickstart`), `simrun://examples/<name>`, `simrun://errors` and `simrun://errors/<code>` (built from the code tables in COMPILER.md and IR.md; a test checks every code the core reports is there), `simrun://schemas/{ir,summary,data}`, `simrun://runs/<run_id>/{summary,report,result}`, and since M5 `simrun://stdlib/profiles` (the standard library's source and defaults), `simrun://stdlib/<library>` (each built-in library: `managed`, `resilience`) and `simrun://examples/experiments/<name>` | Done |
| Prompts | `design_system` (the end-to-end flow: intake, model, run, compare, design document), `investigate_run`, `review_design`, `design_within_budget`; each also readable as `simrun://prompts/<name>` for clients without MCP prompts | — |

Output size: `simrun_run` returns a brief summary by default (status, SLOs, requests, phases, findings without evidence; about 4 KB for the retry storm); `detail: "full"` returns everything.

## 6. Implementation notes (design)
- Official `mcp` Python SDK (FastMCP-style tool declarations). Each tool is a one-line call into `simrun.ops`; tool input/output schemas are generated from the same pydantic models the CLI's `--json` uses.
- `simrun.ops` calls the C++ core through `simrun._core` (`Compiler`, `Estimator`, `Simulation`). `check` runs in-process (fast, no model execution). Runs execute in a **worker process pool** (`concurrent.futures.ProcessPoolExecutor`, one run per worker at a time). A crashing or over-budget run kills a worker, never the server.
- Long operations send `notifications/progress`. After a wall-clock budget (default 30 s) the tool returns `status: "running"` with the ID; the agent checks with `simrun_runs`.
- Replications and experiment cells run in parallel across workers. Each run is single-threaded and deterministic, so parallelism doesn't affect results.
- Security: reads and writes only inside the workspace; imports resolve only to the stdlib and the workspace; read-only SQL sandbox; no network access from runs (oracles, post-v1, go through an explicit allow-list).

## Connecting and checking

`simrun mcp --check` runs the handshake, reads the quickstart and the standard library, and checks and runs a small model in-process, one line per step: the first thing to try when a client shows no tools. Tool calls with unknown or missing arguments get an error naming them and listing what the tool takes. Setup for Claude Code and Claude Desktop: [AGENTS.md](AGENTS.html); a session with real output: [SHOWCASE.md](SHOWCASE.html).

{% endraw %}
