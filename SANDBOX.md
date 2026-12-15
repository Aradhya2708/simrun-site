---
title: "The sandbox: sketches"
---
{% raw %}
# The sandbox: sketches

A **sketch** is an architecture drawn from abstract boxes and arrows (clients, a gateway, services,
a database, a cache, a queue with workers, …) together with its load, its requirements and the
scenarios to try. SimRUN compiles a sketch into a `.sim` model, simulates it, and puts the results
(latency, availability, load per box, backlog, cost per month) back on the drawing. The sandbox's
canvas and its assistant both edit the same sketch document.

- Schema: [`schemas/sketch.schema.json`](../schemas/sketch.schema.json) (`simrun.sketch/1`), generated
  from the palette (`python -m simrun.sketch.schema`).
- Templates: [`examples/sketches/`](../examples/sketches) (URL shortener, online shop checkout, photo
  sharing). Together they use every kind of box.
- Code: `simrun.sketch` (`model.py`: the document and its validation; `presets.py`: the palette;
  `compile.py`: sketch → `.sim`; `results.py`: results per box).
- Surfaces: the canvas at `http://127.0.0.1:8642/sandbox/` (`simrun serve`, below),
  `ops.sketch_check`, `ops.sketch_run` and `ops.sketch_results`, the MCP tool `simrun_sketch`, and
  the HTTP API of `simrun serve` (below).

## The document

```json
{
  "schema": "simrun.sketch/1",
  "name": "URL shortener",
  "requests": [{"name": "Redirect", "share": 0.95}, {"name": "Shorten", "share": 0.05, "writes": true}],
  "zones": 2,
  "nodes": [
    {"id": "users", "kind": "client", "settings": {"rate_per_s": 2000}},
    {"id": "api", "kind": "service", "label": "Link API", "settings": {"replicas": 3}},
    {"id": "links_cache", "kind": "cache", "settings": {"hit_ratio": 0.95}},
    {"id": "db", "kind": "database", "settings": {"replicas": 2}}
  ],
  "edges": [
    {"from": "users", "to": "api"},
    {"from": "api", "to": "links_cache", "timeout_ms": 50},
    {"from": "links_cache", "to": "db"}
  ],
  "requirements": {"p99_ms": 100, "availability": 99.9, "budget_per_month": 1500},
  "scenarios": [
    {"name": "peak", "load": 3},
    {"name": "zone_loss", "faults": [{"type": "zone_down", "target": "zone-a"}]}
  ]
}
```

- **Requests**: the request types the clients send. Each has a default `share` of the load, and
  `writes` says whether it changes data. That decides which operation a data box does.
- **Nodes**: `id` (lower case, used in the model), `kind`, `label` (shown on the drawing and in
  design documents), `settings` (every one has a default, below), `preset` (a ready-made part from
  the catalog, below: the settings start from it, and those written on the box win) and `position`
  (the canvas's; it doesn't affect the model).
- **Edges**:
  - `requests`: the request types the arrow carries. Leave it out for all of them.
  - `share`: the fraction of those requests that take the arrow (0.3 means three in ten).
  - `timeout_ms` (default 1000) and `retries`.
  - `optional`: the caller carries on when this call fails.
  - `mode`: `"send"` makes the arrow fire-and-forget.
  - `breaker`: a circuit breaker from the `resilience` library: `standard` (opens when half the
    calls of 10 s fail, for 30 s), `fast` (25% over 5 s, for 5 s) or `tolerant` (80% over 30 s,
    for 60 s).
- **Requirements**: a p99 and an availability target for every request type, with overrides per
  type in `requests`, and an optional monthly budget.
- **Scenarios**: a `load` multiplier on every client, and `faults`:
  - `zone_down` (a zone);
  - `node_down` (every instance of a box);
  - `slow` (a box, `factor` times slower);
  - `errors` (a box, `percent` of its requests failing at once);
  - `split` (the network between box `target` and box `other` is cut);
  - `slow_network` (the network between them is `factor` times slower).

  Each fault takes `at_s` and `for_s`. A scenario can also set its own `p99_ms`, `availability`
  and `budget_per_month` (for example, a looser budget on a sale day).
- **More**: `extra`, any further `.sim`, kept as written (see "The .sim file" below).
- **Simulation**: `horizon_s` (default 60) and `seed`.

## The palette

The canvas groups the kinds by what they are for:
- **Traffic**: clients;
- **Front door**: CDN, load balancer, gateway;
- **Compute**: service, function, worker;
- **Messaging**: queue, stream;
- **Data**: database, key-value store, cache, object store;
- **Outside**: external API.

Each kind lists its ready-made versions from the catalog, and a search box finds both.

| Kind | Stands for | Settings (defaults) | Built from |
|---|---|---|---|
| `client` | Where the load comes from | `rate_per_s` (100), or `users` × `per_user_per_day`; `mix`; a burst: `burst_factor` (×), `burst_at_s`, `burst_for_s` | one `workload` per request type (and one per burst, with `between`) |
| `cdn` | Edge cache in front of an origin | `hit_ratio` (0.8), `latency_ms` (15), `price_per_million` (0.75) | `cdn` (managed) |
| `load_balancer` | Spreads requests | `workers` (4), `replicas` (2), `price_per_hour` per worker (0.02), `rate_limit_per_s`, `detect_s` | `nginx` |
| `gateway` | The front door, routes by request type | as the load balancer | `nginx` |
| `service` | Your code | `work_ms` (5), `cores` (2), `threads` (64), `replicas` (2), `queue_limit` (1000), `price_per_hour` (0.05 per vCPU), `parallel`, `rate_limit_per_s` (a token bucket per instance: over it, error 429), `detect_s` (callers keep sending to a crashed instance this long), autoscaling: `max_replicas`, `scale_up_at` (0.7), `scale_down_at` (0.3), `boot_s` (30) | a service (`replicas N max M`), plus an `every 15s` rule when it autoscales |
| `function` | Serverless code | `run_ms` (20), `cold_start_share` (0.02), `cold_start_ms` (400), `concurrency` (1000), `price_per_million` (2) | `function` (managed) |
| `worker` | Background consumers of a queue or stream | `work_ms` (20), `machines` (2), `consumers_per_machine` (4), `price_per_hour` per machine (0.10), `writes` | a priced `process` |
| `queue` | Messages until a worker takes them | `latency_ms` (12), `price_per_million` (0.40), `visibility_s` (30), `max_deliveries` (5) | `queue_service` + `topic` |
| `stream` | Ordered, partitioned log | `partitions` (4), `price_per_hour` per partition (0.05), `visibility_s`, `max_deliveries` | `kafka_partition` + `topic` |
| `database` | Relational database | `engine` (postgres, mysql), `vcpus` (4), `pool` (20), `replicas` (1), `query_ms`, `write_ms`, `price_per_vcpu_hour`, `detect_s` | `postgres` / `mysql` |
| `key_value` | Managed key-value table | `read_ms` (4), `write_ms` (7), `limit_per_s` (3000), `price_per_million` (1.25) | `kv_store` (managed) |
| `cache` | In-memory cache | `hit_ratio` (0.9), `nodes` (1), `price_per_hour` per node (0.10) | `redis` |
| `object_store` | Blob storage | `get_ms` (20), `put_ms` (40), `price_per_million` (0.40) | `s3_like` |
| `external` | Someone else's API | `latency_ms` (80), `error_percent` (0), `price_per_million` (0) | a service that waits |

The defaults are the libraries' rough defaults, not measurements. Every number a sketch passes to
a library part carries `@source("sketch: <box>, <setting>")`, so the assumptions ledger says which
box and setting it came from.

## The catalog of ready-made parts

The built-in `.sim` library `catalog` (`core/compiler/stdlib/lib/catalog.sim`) holds ready-made parts.
Each is a profile that builds on a standard one (`profile postgres_4vcpu extends postgres(vcpus: 4, …)`)
and says what it is (`label`, `family`, `about`). A model uses one directly:
`import "catalog"` and `service db = postgres_4vcpu()`. The parts are:
- **Server sizes:** general purpose 2, 4 or 8 vCPU; compute optimized; burstable; a small web API;
  an autoscaled API.
- **Databases:** PostgreSQL small, 4 vCPU, or 8 vCPU with two copies; MySQL.
- **Caches:** Redis small, or two large nodes.
- **Managed services:** key-value table, object storage, CDN, function, queue, Kafka topics.
- **Common outside APIs:** payment provider, email, SMS, maps, LLM.
- **Traffic shapes.** Clients aren't services, so these few live in `sketch/catalog.py`, not in the
  library.

Prices are approximate on-demand list prices (us-east, 2025) to make costs plausible, not quotes;
every entry and the canvas say so.

One list serves every surface:
- the canvas's palette, through `GET /api/sketch/palette` (with `groups` and `catalog`);
- agents, through the MCP resource `simrun://sketch/catalog` (and `simrun://sketch/palette` for the
  kinds and their settings);
- any sketch, by naming an entry on a box: `{"id": "db", "kind": "database", "preset":
  "postgres_4vcpu"}`.

The sketch reads each entry's settings from the compiled library: the model echo gives every service
its profile chain (`profiles`, the entry first) and its arguments in plain units (`args`). The root
of the chain says the kind of box (`postgres` → database, `app_service` → service, `external_api` →
outside API, and so on). A box made from an entry compiles to the entry plus what the box changed:
`service db = postgres_8vcpu_ha(pool: 50) { … }`, with `import "catalog"`. That is the same model
as the settings written out. When the box undoes something only the entry's body sets (clearing its
failure detection, say), the box compiles to the root profile instead.

In the `.sim` file, naming an entry links the box to it: write `service db = postgres_4vcpu(pool: 60)`
and the box becomes a "PostgreSQL · 4 vCPU" whose own setting is the pool (the file needn't import
the library; the drawing adds the import).

A team adds its own parts as `.sim` libraries in `~/.simrun/catalog/` (or `$SIMRUN_CATALOG`):

```sim
import "catalog"
profile our_api extends general_4vcpu() { label "Our standard API"; family "Ours"; replicas 3 }
```

Every profile with a `family` is an entry (those without are bases to build on). A box made from one
imports the team's file. A profile with a built-in entry's name is ignored, with a note in the
catalog's `notes`. The canvas marks team entries "your catalog".

## Components: draw once, place many times

A sketch's `components` are parts drawn once: each has its own `nodes` and `edges`, the boxes callers
reach (`expose`: `[{"node": "api", "requests": ["Checkout"]}]`; by default, the boxes that call and
that nothing inside reaches) and *ports* (boxes of kind `port`, each with an `interface`): something
outside the component that its boxes call.

```json
"components": [{"name": "Shop", "nodes": [{"id": "api", "kind": "service"}, {"id": "db", "kind": "database"},
                                         {"id": "pay", "kind": "port", "interface": "Payments"}],
                "edges": [{"from": "api", "to": "db"}, {"from": "api", "to": "pay", "requests": ["Checkout"]}]}],
"nodes": [{"id": "eu", "kind": "component", "definition": "Shop", "settings": {"zone": "zone-a"}},
          {"id": "stripe", "kind": "external"}],
"edges": [{"from": "users", "to": "eu"}, {"from": "eu", "to": "stripe", "port": "pay"}]
```

- A box of kind `component` places one copy, in one zone (every box of the copy runs there). Arrows
  into it reach what the component exposes for the request; an arrow out of it wires one of its ports
  (`"port"`; optional when there is one) to a gateway, load balancer, service, function, CDN or
  external API.
- It compiles to `component Shop(zone: zone = zone-a) { … }` once and `component eu = Shop() { wire
  pay = stripe }` per copy (LANGUAGE §21–§22). An `expose` line is written for each request type that
  reaches a copy, an `interface` per port lists the request types that cross it, and the boxes ports
  are wired to `implement` it. Handlers inside the component are those any copy needs.
- Faults may name a copy (`"target": "eu"`: every box of it) or a box inside it (`"eu.db"`).
- **Results:** each box inside each copy gets its own numbers under `<copy>.<box>` (`eu.db`), with a
  label like "Shop Europe · Shop database"; the copy itself gets the roll-up: its busiest box's
  utilization, the costs of all its boxes added, and every finding.
- **The .sim file:** a component is a `// ── component Shop ──` part holding its label, `uses` ports,
  `expose` lines and its boxes as indented `// ── box api ──` parts. Edit a box there and every copy
  changes; add or remove boxes, ports or exposures; place, move or rewire a copy on its
  `component eu = …` line. A component still placed can't be removed.
- **On the canvas:** a placed copy shows its boxes inside a frame (▴ / ▾ shrinks it to one box and
  back), each with that copy's results. ✎ (or "Edit …" in the panel) opens the component as its own
  canvas; clicking a box inside a frame edits the component too, and the panel says how many copies
  change. Shift-click several boxes and "Make component" turns them into a component placed once:
  arrows into them go to it (keeping which requests reached which box), arrows out become ports wired
  to what they called, and faults on them follow them inside. The palette's Components group places
  copies, starts a new component, and inside one offers the Port; a placed copy's panel picks its
  component, its zone and what each port is wired to.
- Problems inside a component name the box `<Component>/<box>` (`Shop/db`). Components can't hold
  other components in a sketch yet (the language allows it).

## How a drawing is read

- **Clients** send each request type of their mix along the one arrow that carries it. Each
  (client, type) pair becomes a workload at the client's rate × the type's share × `PEAK`.
- **A box that calls** (a gateway, load balancer, service, function or worker) handles every request
  type that reaches it. For each type it does its own work, then calls along each arrow out of it
  that carries the type. The calls go in the order the arrows were drawn, or all at once for a
  service set to `parallel`. A failed call fails the request with error 503, unless the arrow is
  optional. A share below 1 makes the call conditional.
- **Data boxes** answer:
  - a database: `Query` or `Write` (writes go to the first copy, reads to any);
  - a key-value store: `Get`/`Put`;
  - an object store: `GetObject`/`PutObject`.

  Which one depends on whether the request type writes.
- **A cache** is cache-aside, done by the caller:
  - Reads check the cache first. On a miss, or when the cache fails, the caller calls what the
    cache's arrows point at, then refills the cache.
  - Writes go to the store behind the cache, then update the cache.
- **A CDN** answers hits at the edge and forwards misses and every write to its origin.
- **Queues and streams** are asynchronous: the caller hands the message over and carries on.
  - Every worker an arrow from a queue or stream points at gets every message, at least once.
  - A worker's consumers take one message at a time, process it and call along the worker's
    arrows.
  - When those calls succeed, the consumer acknowledges the message. When a call fails, the message
    is delivered again later.
  - A stream keeps order per partition, so its partitions bound how many messages are processed at
    once. A queue doesn't keep order.
- **Zones** are `zone-a`, `zone-b` and so on, in one region:
  - Replicated boxes spread over the zones; single ones live in `zone-a`.
  - Managed services (key-value, object store, queue, CDN, function, external APIs) run in every
    zone.
- **Problems** with a drawing come back before anything runs, each naming its box or arrow. Examples:
  a cycle of calls, a database with arrows going out, a worker without a queue, a request type sent
  along two arrows. A box that no request reaches is still built (it costs money, and a scenario
  may name it); a note says so.
- **Deterministic**: the same drawing gives the same model, hence the same `model_id`, and runs are
  reused.
  - The compiler reads a sketch in a fixed order: boxes by id, request types and scenarios by name,
    arrows by the box they leave.
  - So the order of the document's lists doesn't matter, and moving boxes around changes nothing.
  - The order of one box's own arrows does matter: it is the order of its calls.

## Results per box

- `ops.sketch_check(sketch)` returns:
  - the generated `source`, with a `source_map` (line ranges → box or arrow) and `components` (box →
    model names);
  - the compiler's diagnostics, each `at` its box;
  - an instant analytic `estimate`: utilization per box and the cost per month.
- `ops.sketch_run(sketch, scenario=…)` runs one scenario and adds `nodes`: per box, the peak
  utilization, the cost per month and the ids of the findings about it.

## The server (`simrun serve`)

The sandbox's HTTP API. It sits behind the same protections as the rest of `simrun serve`:
- it listens on 127.0.0.1 only and checks the Host header;
- POSTs must be same-origin JSON;
- no file paths are accepted from the browser.

Code: `serve.py` (`App`), `sketch/store.py` (saved sketches) and `jobs.py` (background jobs).

| Request | What it does |
|---|---|
| `GET /api/sketch/palette` | The kinds of box with their settings (title, unit, bounds, default, help), the fault types, the schema id |
| `GET /api/sketch/templates`, `GET /api/sketch/templates/<name>` | The templates and one template's document |
| `POST /api/sketch/check` `{sketch, scenario?}` | Checks a drawing as it is, saved or not: problems, diagnostics `at` their box, the instant estimate (utilization per box, cost per month). The canvas calls it as you draw |
| `GET /api/sketches` | Saved sketches, most recently updated first |
| `POST /api/sketches` `{template?}` or `{sketch?}` | A new sketch, from a template, a document, or blank (version 1) |
| `GET /api/sketches/<id>[?version=n]` | A version (default: the latest), with `latest` and who saved it |
| `POST /api/sketches/<id>` `{sketch, base_version, by?, note?}` | Saves a new version. 409 when someone saved after `base_version`, so the person and the assistant never overwrite each other |
| `GET /api/sketches/<id>/versions`, `GET /api/sketches/<id>/jobs` | The version history, and the sketch's jobs |
| `POST /api/jobs` `{sketch_id, version?, scenarios?, replications?}` | Simulates a saved version's scenarios in the background (default: `normal` and every scenario of the sketch; 1 replication) |
| `GET /api/jobs/<id>/events[?after=n]` | Server-sent events: `queued`, `started`, `scenario` (a finished scenario: run id, SLOs met, cost), `cancelling`, `finished`. Each has a sequence number; a stream resumes after `?after=n` or `Last-Event-ID` |
| `GET /api/jobs/<id>` | The job's status and results so far |
| `GET /api/jobs/<id>/results/<scenario>` | One scenario per box, plus the SLO verdicts, cost against the budget, timeline and faults (below) |
| `POST /api/jobs/<id>/cancel` | Skips scenarios that haven't started; a running one finishes |
| `POST /api/jobs/<id>/design` `{title?}` | The design of the job's runs: `{design_id, url: "/designs/d_…/"}` (the review page) |
| `POST /api/sketches/<id>/variants` `{version, label}` | Names a version (a variant); an empty label removes the name. `GET /api/sketches/<id>/versions` lists them with their `variant` |
| `POST /api/compare` `{sketch_id, versions: [2–4], seeds?}` | Compares the versions in every scenario they share: a background job (`scenarios` in the answer) whose result is an `experiment_id` |
| `GET /api/sketches/<id>/optimize[?version=n]` | What a version offers to optimize: `settings` (each box's sizes, each arrow's timeout and retries, as genes `api.replicas` or `api->db.timeout_ms`, with `current`, a suggested `range` or `values`, and `role` capacity or policy), `presets` (catalog parts per box) and `scenarios` |
| `GET /api/sketches/<id>/review` | What Review shows: `design` (the design view, `simrun.design/2`, of the latest finished run or comparison; its `review` holds `overview`, `money`, `parts`, `tiers`, `connections`, `single_points`, `limit` and `scenarios` (per scenario: the run over time, its faults and their parts, and the blast radius)), `source` (`kind` run or compare, `job_id`, `created`, the `version` it describes), `latest_version`, `sizes` (`source` optimizer or explained; why each setting is its size: `settings` with `verdict` needed / slack / smallest / untried, `text`, `misses`, `run_id`; or a `reason` when no optimization evaluated the version), `history` (`versions` with author, note, cost and scenarios met; `steps` with `changes`, `parts` cost changes, `effects` per scenario, `paired`, `regressions`, `trade_off` and `summary`; `optimizer` marks), and the `url` of the static document; `design` is null with a `reason` before any run |
| `POST /api/optimize` `{sketch_id, version?, search: {gene: {range \| values}}, presets?: {box: [part ids]}, scenarios?, evaluations? (8–400, default 60), relaxations? (default true)}` | Searches for the cheapest design that meets every target and the budget in `normal` and the chosen scenarios (default: all), in the background: a job (`kind` `optimize`, `space_size` in the answer). Its events add `phase` (`text`) and `progress` (`looked_at`, `simulated_in_full`, `feasible`, `best` so far). Its result (`results.optimize`): `outcome` (`found`, `unconfirmed`, `none_feasible`), `design` (`values`, `cost_per_month`, `misses`, `presets` and the changed `sketch`, with every scenario), `skipped_scenarios`, `relaxations` (only when nothing fits), `search` counts and the `optimization_id`. Cancelling stops it at its next batch. See docs/OPTIMIZE.md |
| `POST /api/explain` `{sketch_id, version?, seeds? (1–10, default 2)}` | Explains the sizes of a version no optimization evaluated, in the background: a job (`kind` `explain`) that runs the design as drawn in every scenario, then each paid-for size one step smaller in the scenarios it meets (paired seeds, stopping at the first failure). Events: `phase` (`text`) and `progress` (`done`, `total`). The record is stored under `explanations/` and read by the review's `sizes`. Cancelling stops it before its next run. |
| `GET /api/experiments/<id>`, `GET /experiments/<id>/report.html` | A comparison per variant and scenario, the differences found, the recommendation, and the full report |
| `POST /api/assets` `{data}` | Stores a picture for the drawing (a PNG, JPEG or WebP data URL, up to 10 MB) once, by its content: `{url: "/api/assets/<hash>.png", bytes}`. `GET` that URL serves it |
| `POST /api/assistant/interpret` `{images, words?, answers?, into?, frame?}` | Reads drawings or pictures into a draft design (below, "Drawing"). Nothing is saved. 503 when the assistant isn't set up |
| `GET /api/assistant/status[?sketch_id=]` | Whether the assistant can run (and why not), its model and budget; with a sketch, its conversation's state and what waits on the person |
| `POST /api/assistant/message` `{sketch_id, text, about?}` | A message to the design's assistant. `about` is what it is about (`boxes`, `arrows`, `point`). While a question waits, the message answers it; while a proposal waits, it asks for a change to it |
| `GET /api/assistant/events?sketch_id=[&after=n]` | Server-sent events of the conversation (below, "The assistant"), resumable like a job's |
| `POST /api/assistant/reply` `{request_id, answer}` or `{request_id, decision, text?, force?}` | Answers a question, or decides on a proposal: `accept` saves it as a new version by "assistant" (409 when the person saved since, unless `force`), `reject`, or `revise` with what to change |
| `POST /api/assistant/explain` `{job_id}` | Asks the assistant what a finished run means (on request only) |
| `POST /api/assistant/signin` `{}` or `{cancel: true}` | Starts "Sign in with Claude" (`ant auth login`, in the browser of the computer running the server), or stops it. `GET /api/assistant/status` shows its progress (`sign_in`) and which credential is used (`credentials`: `api_key`, `token`, `signed_in` with the workspace, never the credential) |
| `POST /api/assistant/signout` `{}` | Removes the saved sign-in (`ant auth logout`) |
| `POST /api/assistant/backend` `{backend}` | Runs the assistant on `claude_code` (Claude Code with your Claude plan) or `managed` (the Claude Platform). `GET /api/assistant/status` says which (`backend`) and the state of both (`backends`) |
| `POST /api/assistant/bridge` `{token, session, name, arguments}` | A tool call from the assistant's Claude Code process (`bridge.py`); refused without the server's secret |

**How jobs run:**
- A job's scenarios run in parallel on a thread pool.
- Identical runs come from the workspace instead of running again.
- Jobs are kept in `jobs/j_….json`, so their results survive a restart. A job that was still running
  when the server stopped is reported as `interrupted`.
- Saved sketches are `sketches/s_…/v0001.json`, `v0002.json` and so on, plus `meta.json`.

**A scenario's results per box** (`nodes.<box id>`):
- `utilization_peak` and `utilization_mean`;
- `series` over time (`utilization`, `queue`, `down`, one value per bucket of `bucket_s`);
- `cost_per_month`;
- `findings` (ids);
- for queues, streams and workers, `messages`: published, acknowledged, duplicates, dead-lettered,
  backlog, p99 lag and end-to-end time.

Findings and fault labels use the drawing's labels ("Link cache down", "subscription Email
sender: …"), not the model's names.

## The canvas

`simrun serve`, then open `http://127.0.0.1:8642/sandbox/`.

**Start screen:** a blank design, one of the templates, or one of your saved designs (each design's
address is `/sandbox/#s_…`).

**Editor:**
- **Parts** (left): drag one onto the canvas, or click it to add it next to the others.
- **Canvas** (middle):
  - Connect two boxes by dragging from a box's right edge to another box.
  - Delete with Delete or Backspace; undo with Ctrl+Z, redo with Ctrl+Y or Ctrl+Shift+Z.
  - Right-click for what you can do with a box, an arrow, a component, several boxes or a spot:
    ask the assistant about it first (below, "The assistant").
  - The canvas pans, zooms and has a minimap.
  - A box shows its size and a load bar, with a badge when it is overloaded, down or backed up.
    Before a run, the instant estimate drives these; after one, the simulation.
  - Arrows show what they carry, the share of requests that take them, "on miss", "optional" and
    retries. Their thickness follows the traffic, and asynchronous arrows are animated.
- **Panel** (right):
  - With a box or arrow selected, its settings: each box kind's settings come from the palette,
    with units and bounds.
  - With nothing selected, the design's: name, targets, budget, request types, zones, scenarios with
    their faults, and simulated time.
  - **Results:**
    - what to fix before a run;
    - one tab per scenario, with a dot for met or failed;
    - the targets with their results, and the cost against the budget;
    - findings (clicking one selects its box);
    - for the selected box, its load over the run with the fault shaded, and its messages;
    - the generated `.sim` model.
- **Top bar:**
  - the design's name, and whether it is saved and at which version (each change is saved after a
    moment, as a new version);
  - undo and redo, **Variants** and **Optimize** (below);
  - the cost per month (the estimate before a run; the simulated cost of the scenario shown after);
  - whether the drawing is ready;
  - **Run** (every scenario in the background, with progress), **Stop**, and **Write design
    document**.

Reopening a design shows its latest run. When the drawing changed since, a notice says so and the
boxes go back to the estimate.

**Replay.** The results of a scenario include a timeline:
- requests per second that succeeded and failed, and the mean latency;
- the faults shaded;
- a slider and a Play button.

Moving it shows that moment on the drawing: each box's load, its queue ("120 waiting") and whether
it is down, with the time and the active fault at the top of the canvas. **Peak** goes back to the
whole run.

**Variants.** The **Variants** button names versions of the design ("As drawn", "Bigger
database"). A named version is a variant; saving keeps making versions, and only the named ones are
listed. Pick two to four and **Compare**:
- In the background, SimRUN runs an experiment over every scenario they all have. Each variant gets
  the same random requests, so the differences are the design's.
- **Recommendation:** the cheapest variant that meets every target and budget in every scenario.
  Otherwise the closest one, and what each variant misses.
- **One table per scenario:** each variant's targets met, the p99 and availability of each request
  type, and the cost per month. A value is marked ▲ or ▼ when it is clearly better or worse than the
  first variant (paired 95% intervals).
- A link to the full report.

**Open** makes a variant the design being edited (saved as a new version).

**Optimize.** The top bar's **Optimize** finds the cheapest version of the design that meets every
target and the budget (`simrun.optimize`, docs/OPTIMIZE.md; it runs on the server, no AI involved):
- **Settings to search**, grouped by box: each box's sizes (instances, vCPUs, cache nodes, machines,
  partitions are ticked; threads, connection pools and worker processes are offered), and each
  arrow's timeout and retries. Each shows its current value; set the range to search.
- **Ready-made parts to choose between**, per box (at most 8 combinations).
- **Scenarios that must pass.** Normal always does. Untick one the design can't survive whatever its
  size (a zone loss that takes the only database primary), or nothing fits.
- **Quick, Normal, Thorough**: how many designs it may look at (30, 60, 150), and the number of
  possible designs.

While it runs: the best cost found so far, how many designs it has looked at and simulated in
full, what it is doing, and **Stop**. Most designs are ruled out by the estimate or one short run;
only promising ones are simulated with replications, and the best is checked again on fresh
requests. The answer shows what changes ("now → optimized"), and when nothing fits, the closest
design, what it misses, and what loosening one limit would do. **Use as a variant** names the
version it started from "As drawn" (unless it has a name), saves the answer as a new version named
"Optimized · <cost>/month", makes it the design being edited (Undo goes back), and opens
**Variants** to compare the two in every scenario, including any that weren't required.

**Review.** The top bar's **Design | Draw | Review** switch. Review shows what the latest results say
about the design (docs/DESIGN_VIEW.md). It is built from the sketch's latest finished run, or from its
latest comparison, where it shows the design the comparison picked. It says which version that is, and
warns when you're editing a newer one.

The map stays on screen: one row per tier, arrows thicker for more traffic and dashed for messages.
Beside it, one of two lenses:
- **Overview** answers "does it work and what does it cost":
  - a verdict sentence: where it meets every requirement and the bill against the budget, then each
    failing scenario's effect on users ("every request fails while it lasts (20 s in the test)") and
    which parts it takes down;
  - three numbers with what to compare them with (cost vs budget and the previous design, the load
    handled vs normal, scenarios met);
  - the bill as a strip, a card per scenario that fails or is too close to call, and what it survives;
  - what changed since the design it was compared with, part by part, with what each change cost.
- **Money:**
  - each part's monthly cost: instances or per-request, and its share;
  - how busy it gets and in which scenario;
  - the capacity paid for but unused even in the busiest scenario, with where it is needed;
  - cost per request type (split by calls) and cost per scenario when it varies.

- **Load:**
  - a scenario strip and a timeline: drag it or press Play, and the map shows each part's load and queue
    at that moment;
  - the part that runs out of CPU first and near what load (an estimate);
  - each part's busiest share and queue, and headroom.
- **Failures:**
  - the failing scenarios with faults, opened at the middle of the first fault: parts down (red), short
    of instances (dashed), and the failed requests' paths lit;
  - the effect and its cause, the blast radius (which request types failed), the single points of
    failure with what removes each and its cost, and the faults survived.

- **History:**
  - a chart of every version by monthly cost and scenarios met, joined in the order they were made and
    shaped by who made them (you, the assistant, the optimizer);
  - each step: what changed in words with each part's cost change, the cost before and after, the
    effect per scenario (paired when a comparison ran both versions), regressions marked, and the trade
    the step made ("The optimizer had to pass …; zone A lost wasn't required, and zone A lost got
    worse … The saving came from …"). The map flags the parts the step changed.

- **Latency:** per scenario, a bar per request type: its p99 against the target, split into waiting and work
  at each part and the time between parts (network, timeouts, retries), with the part that takes most of it
  marked on the map. The split is an estimate from each part's measured averages.
- **Evidence:** the verdicts that rest on guesses, every number the results rest on (library defaults, the
  drawing's estimates), why each part is the size it is (the design one step smaller and what it misses, from
  the optimizer), and the command, seed and run id that reproduce each run. Parts with library-default numbers
  are marked on the map.

Money also says why each size is needed, and the part drawer has a "Why this size" section. For a design the
optimizer never evaluated, **Explain the sizes** (in Money and Evidence) runs it with each paid-for size one step
smaller, in the scenarios it meets, and fills these in (a few dozen short runs at most, with progress and Stop).

Hovering a card or a row marks its parts on the map: a failing scenario's cards mark what is down and
what runs short. Clicking a part opens its drawer: its kind, size and zones, its cost, how busy it is
in each scenario, the requests through it, findings and the assumptions it rests on. **Share** opens
this review as a page of its own (`/designs/d_…/`, the design's `review.html`): frozen, with the History
and the sizes as they are now, one file that opens without the sandbox, also offline, and prints as the
static document. **Document** opens the static design document.

**The code:**
- It lives in `frontend/`: Vite + React + TypeScript + React Flow (`@xyflow/react`), all MIT.
- `npm run build` writes the page into `python/simrun/web/sandbox/`, which ships in the wheel, so
  people using SimRUN don't need Node.
- `npm test` runs the unit tests of the editing logic (`src/model.ts`), the drawing (`src/drawing.ts`)
  and the assistant's diffs.
- `npm run dev` serves the page with hot reload and forwards `/api` to a `simrun serve` on 8642.
- Nothing loads from a CDN: the page keeps the server's `script-src 'self'` policy.

## Drawing

Like a whiteboard: sketch the system roughly first, then let the assistant turn it into boxes and
arrows that run.

**Draw mode** (the top bar's **Design | Draw** switch):
- **Tools:** select (V), pen (P), rectangle (R), ellipse (O), diamond (D), arrow (A), text (T),
  eraser (E); four colours. Shapes have a hand-drawn look (`roughjs`), pen strokes follow the
  pointer's pressure (`perfect-freehand`).
- **Select:** click a mark, Shift-click for more, or drag a marquee; drag to move them; Delete
  removes them. Pan with the middle button or Space+drag; the wheel zooms.
- **Pictures:** **Image…**, drag a file onto the canvas, or paste (Ctrl+V). PNG, JPEG or WebP up to
  10 MB: a whiteboard photo, a screenshot, a diagram from elsewhere. Pictures are stored in the
  workspace (`pictures/`) and the drawing holds their address.
- Every gesture is one undo step (Ctrl+Z, Ctrl+Y).

In Design mode the drawing stays behind the boxes, faded (**Hide sketch** hides it). It is part of
the sketch document (`drawing.elements`: `stroke`, `rect`, `ellipse`, `diamond`, `arrow`, `line`,
`text`, `image`, each with a position, size, colour and seed) and saved with it, but never
simulated: it doesn't change the model or its `model_id`.

**Turn into a design** (or **Turn selection into a design**) sends a picture of the drawing to
Claude (`simrun.assistant.interpret`: one structured call to `claude-opus-5-5` with adaptive
thinking, the palette, the catalog and the sketch rules). The answer is a draft:
- shown on the canvas, dashed, where the marks were drawn;
- with a card: what Claude understood, what it assumed, what it asks (options or your own words),
  and anything still to fix;
- **Answer and redraw** reads it again with your answers and words; **Use this design** makes it the
  design (one undo step, the drawing kept); **Discard** drops it.

A draft that doesn't compile is sent back to Claude with the problems (up to three tries).

## The assistant

Claude, working on the open design (`simrun.assistant`; Claude Managed Agents). It reads the design,
runs the simulator for its numbers rather than guessing, proposes changes you accept or not, and asks
when something is unclear. Its tools run in `simrun serve` itself: `get_design`, `check_change`,
`simulate`, `get_results`, `compare`, `propose_change`, `ask_person` and `highlight`.

**Where to ask:**
- **Right-click** a box, an arrow, a component, several boxes or a spot on the canvas: **Ask the
  assistant about this…** opens a small window there. The question goes with what it is about (the
  boxes, their settings and neighbours; for a spot, the boxes near it) and the answer streams in.
- The **Assistant** tab (right panel): the whole conversation, for anything about the design.
- **Results → Explain these results** (also in the Assistant tab): what the latest run means and
  what to change. Only when you ask.

**What it does there:**
- Its activity shows as short lines ("Simulating normal, peak…").
- A **proposed change** shows what it adds, removes and changes, with the estimated cost.
  **Preview** shows it on the canvas (dashed); **Accept** makes it the design as a new version (one
  undo step: Ctrl+Z goes back); **Change it…** says what to do instead; **Reject**.
- A **question** has option buttons or a text field; a question about boxes links to them.
- When it points at boxes, they pulse on the canvas with its note.

**Setting it up.** The assistant runs in one of two places; the top of the Assistant tab switches
between them (the choice is kept in `<workspace>/assistant_backend.json`). Without either, the
assistant's controls say how to turn it on, and everything else works.

**Your Claude plan (Claude Code).** On your own computer, with Claude Code installed and signed in with
a Claude plan (Pro, Max, Team, …), the assistant runs on Claude Code: no key, no API bill, and its use
counts against your plan's limits, like Claude Code itself. It is the default when Claude Code is
signed in with a plan (`claude auth status`). Code: `simrun/assistant/claude_code.py` and `bridge.py`.
- Each design's conversation is one `claude -p` process in streaming-JSON mode, started in its own
  folder (`<workspace>/assistant-claude-code`) with SimRUN's system prompt, no built-in tools, only
  that folder's local settings (none of your settings, hooks, CLAUDE.md or MCP servers), and only
  SimRUN's tools allowed (`--tools "" --strict-mcp-config --setting-sources local --allowedTools
  mcp__simrun__…`). It stops after 10 idle minutes and resumes (`--resume`) with the next message.
- The tools reach SimRUN through `python -m simrun.assistant.bridge`, an MCP server that Claude Code
  starts and that posts each call to `/api/assistant/bridge` with a secret the server makes. Claude
  Code is told never to move a waiting call to the background or time it out
  (`CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS=0`), since a proposal waits for you.
- `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are removed from Claude Code's environment, so it uses
  your plan sign-in (in `-p` mode a key would win). Never `--bare`, which ignores the sign-in.
- Reading a drawing also goes through Claude Code (`--json-schema`, one run per reading).
- SimRUN never sees the sign-in: it starts the unmodified `claude` program and reads its output. It
  shows the plan and organization from `claude auth status`, never the email.
- **Only for you, on your computer.** Anthropic doesn't allow apps to offer Claude.ai login to other
  people or to use someone's plan for them; a shared or hosted SimRUN uses the Claude Platform.
- An earlier conversation continues after a restart, but its messages aren't shown again.
- `SIMRUN_CLAUDE` names the `claude` executable when it isn't on `PATH` (or in `~/.local/bin`).

**Claude Platform (API).** Managed Agents, billed as API usage: install the extra
(`pip install "simrun[assistant]"`), then sign in or use a key.

**Signing in** (no key to copy): **Sign in with Claude** in the Assistant tab runs the Anthropic CLI's
browser login (`ant auth login`) on the computer that runs `simrun serve`.
- A page from platform.claude.com opens: sign in with your Claude developer account and choose the
  workspace. The tab waits up to 5 minutes, then shows "Signed in with Claude · workspace …".
- `ant` saves the sign-in as a profile (`%APPDATA%\Anthropic` on Windows, `~/.config/anthropic`
  elsewhere), and the Anthropic SDK uses and refreshes it by itself: no restart. SimRUN never reads,
  shows or logs the token (`simrun/assistant/login.py`).
- Calls are billed to that workspace as API usage. A Claude.ai chat subscription (Pro, Max) can't be
  used.
- **Sign out** runs `ant auth logout`. Signing in to another workspace sets the agent up again there.
- It needs `ant`: from [its releases](https://github.com/anthropics/anthropic-cli/releases) (check the
  zip against the release's checksums file), or `go install github.com/anthropics/anthropic-cli/v2/cmd/ant@latest`.
  SimRUN looks for it in `SIMRUN_ANT`, on `PATH`, then in `~/.simrun/bin` and `~/go/bin`.
- It is for your own computer. A shared or hosted server uses a key (or workload identity federation).

**A key:** start `simrun serve` with `ANTHROPIC_API_KEY` in its environment; calls are billed to it. A
key in the environment wins over a sign-in (the SDK's order), and the tab says which one is used.
- `SIMRUN_ASSISTANT_BUDGET_USD`: each conversation's budget (default 5). The conversation stops when
  it is reached, and says so.
- `SIMRUN_ASSISTANT_EFFORT`: the assistant's effort (default `high`; reading a drawing uses `medium`).
- `SIMRUN_ASSISTANT=claude-code` or `managed` fixes where it runs (the tab can't switch it then);
  `off` turns it off; `fake` uses a scripted stand-in (no API calls) to try the interface and for tests.
- The agent and its environment are created once and named in `<workspace>/assistant.json`; each
  design has its own conversation.

**Events** (`/api/assistant/events`), each with `seq`, `time`, `type` and `sketch_id`:
`message {role, text, about?}`, `thinking`, `tool {call_id, tool, status, summary?}`,
`proposal {request_id, summary, base_version, sketch, diff, estimate}`,
`question {request_id, question, options, about}`, `resolved {request_id, kind, outcome, decision?,
version?, answer?}`, `highlight {boxes, note}`, `status {state, detail?}`, `usage {cost_usd,
budget_usd}`, `error {message}`.

## The .sim file

The **Code** button, or double-clicking a box or an arrow, opens the whole design as one `.sim` file.
It opens at what was double-clicked: that box's part, or the line of that arrow's call. Each part
starts with a marker line, listed as buttons above the editor:

| Marker | What it holds | Read back into the drawing |
|---|---|---|
| `// ── design ──` | the `sim` line, imports, zones, `const PEAK`, cache and CDN hit ratios | the name, simulated time, seed, number of zones (1–3) and hit ratios. Anything else here is refused with its line: put it under `more` |
| `// ── box <id>: <label> ──` | one box: its service or process (and a queue's topic and subscriptions, an autoscaling rule) | see below. A new `box` part adds a box, its kind read from its `kind` line or profile (`= postgres(…)` is a database, `process` a worker); a removed part removes the box with its arrows |
| `// ── clients <id>: <label> ──` | the clients' rate constant and workloads | the rate (`N/s` or `users(N, M/day)`), the mix, bursts, and the arrows to the boxes they send to |
| `// ── requirements ──` | `slo` and `budget` lines | the targets per request type and per scenario (`slo T during s`), the budgets. Other lines move to `more` |
| `// ── scenarios ──` | one `scenario` line each, its title in the trailing comment | the load and the faults the drawing knows. Other scenarios move to `more` |
| `// ── more ──` | anything else in the language, as written | kept as written. Scenarios written here run as jobs too |

Edit any part, several at once: a call in one box and the handler it needs in another apply together.
- As you type, the file is checked as typed. Errors show on their lines (with the compiler's hint),
  and the panel lists what applying would change in the drawing.
- **Apply** (Ctrl+Enter) is one undo step. An apply that changes nothing the drawing shows saves
  nothing.

**A box's code:**
- If a box's text changed, the drawing is read back from it:
  - its name;
  - its size: instances (and autoscaling), vCPUs, threads, price, CPU time per request, rate limit
    and failure detection;
  - its arrows: a box it calls gets one, a box it no longer calls loses it, and a store it reaches
    through a cache it calls stays the cache's miss path.
- If the drawing as read back gives the same model without the code, the box stays a drawn box.
- Otherwise it keeps your code (`"code"` on the node, a **code** badge on the canvas):
  - the compiler uses that code as written;
  - its settings and arrows still show what was read from it, and are changed in the code;
  - the panel's "Use the drawing's code" drops it.
- The code must declare the box's service or process under its id, because other boxes call it by
  that name.

**What the drawing leaves to code.** The language can do more than the panel offers. Write these
under `more`, or in a box's own code:
- links with their own latency, bandwidth and loss between zones or boxes (`link`, `default link`);
- regions;
- message sizes (`request … { size …; response_size … }`);
- replicated data with stale reads and lost writes (`data … on db { writes …; reads …; failover … }`
  with `read`/`write` in handlers);
- topics with ordering and dead letters beyond the queue and stream boxes;
- keyed state and LRU maps (a cache with a real hit ratio);
- explicit resource pools and bulkheads (`resource`, `acquire`);
- priority queues;
- custom control loops (`every`);
- `check` blocks and `assert`s (with `simrun_fuzz`);
- `observe` metrics;
- closed-loop users;
- quorum calls (`quorum k { … }`), `cancel_on_timeout`, retries with a backoff of your own;
- faults the scenario editor doesn't offer (`set db.cores = 2`, a slow link one way, crashing one
  replica).

`bursty` and `diurnal` arrivals are documented in the language but not built yet; use a burst on the
clients box, or a workload with `between`.

API:
- `POST /api/sketch/source {sketch}` gives `{source, sections}`: the line range of every part, box
  and arrow.
- `POST /api/sketch/apply-source {sketch, source}` gives `{status, sketch, changes, custom}`, or
  `{status: "invalid", diagnostics: [{line, message, help}], problems}`.
- `/api/sketch/box-code` and `/api/sketch/apply-code` do the same for one box.

{% endraw %}
