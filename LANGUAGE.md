---
title: "The `.sim` Language"
---
{% raw %}
# The `.sim` Language

Status: v0.3 (2026-11-22). Implemented by the M2a compiler except where marked; see COMPILER.md "Implementation status". Constructs are marked **v1** or **v1.1**; v1.1 constructs parse in v1 but give `E0001 not yet supported`. Meaning is defined in [SEMANTICS.md](SEMANTICS.html); rule numbers are cited as `S6.4`.

Design rules:
1. **Small.** An agent should be able to hold the whole reference in context (target: the quickstart version of this file plus 5 examples, under 6k tokens).
2. **Declarative structure, imperative handlers.** Topology is declared. Behaviour is straight-line code with blocking verbs.
3. **Units are types.** `5ms`, `800/s`, `1Gbps`, `4KB`, `0.17/h` are checked.
4. **Nothing implicit that matters.** Every default is listed here and appears in the assumptions ledger of each run.

## 1. File structure

```sim
sim "<name>" { <settings> }
import "stdlib/postgres"          // profiles
const RATE = 800/s                // typed constant
param db_cores: int = 4           // run-time parameter (scenarios, experiments, overrides)

zone ... / zone_latency { ... }   // placement (v1)
profile ...                       // reusable templates (v1)
request ...                       // request type metadata (v1)
service ...                       // request-driven entities (v1)
resource / store                  // explicit primitives (v1.1)
process ... / every ...           // background and control processes (v1.1)
group ...                         // load-balanced sets (v1)
link ...                          // explicit channels (v1)
workload ...                      // sources (v1)
fault { ... }                     // base-model faults (v1)
slo ...                           // targets (v1)
scenario ...                      // named variations (v1)
observe { ... }                   // extra metrics (v1)
stop when <condition>             // extra termination (v1)
```
An `experiment` lives in its own file (§13).

### Settings (`sim` block)
| Key | Type | Default |
|---|---|---|
| `time_unit` | `ns\|us\|ms\|s` | `ms` (display only) |
| `seed` | int | `0` |
| `horizon` | duration | **required** |
| `warmup` | duration \| `auto` | `auto` (MSER-5) |
| `replications` | int \| `auto` | `auto` (see DESIGN.md §6.2) |
| `resolution` | duration | `1ns` |
| `currency` | ident | `USD` (display only) |

### Lexical notes
- Names may contain `-` (zone names like `us-east-1a`), so write subtraction with spaces: `a - b`.
- Statements are separated by newlines or `;`. Comments: `// …` and `/* … */`.
- Declarations can appear in any order.

## 2. Types and units

`int`, `float`, `bool`, `duration`, `rate`, `size`, `bandwidth`, `prob`, `price` (`/h`, `/1M` or `/1k` req), `dist<T>`, `ref<Service>`, `result`, `map<K,V>` (v1.1).

Literals: `5ms 2s 300us`, `800/s`, `4KB 1MB`, `1Gbps`, `0.01`, `99.9%`, `0.17/h`, `0.40/1M`, `2.0/1k`, `true`.
A per-request price glues its unit to the number: `0.40/1M` (per million) or `2.0/1k` (per thousand,
also `/1K`); `2.0/1000` is a division that gives a plain number, so `request_cost 2.0/1000` is E0301
(the error shows both forms).
Rates and prices per time take `/s`, `/min`, `/h`, `/day`, `/week` and `/month` (a billing month: 730 h). Prices carry no currency: amounts are in the model's own. `users(count, per_user, peak: f)` turns people into a request rate: `users(50000, 40/day, peak: 3)` is 50,000 × 40 a day × 3 ≈ 69/s (usable wherever a rate is, e.g. `arrivals poisson(users(…))`).
Arithmetic is unit-aware: `duration * float → duration`, `size / bandwidth → duration`, `1 / rate → duration`, `rate * float → rate`.

### Distributions
`const(x)`, `uniform(a, b)`, `exp(mean)`, `normal(mean, sd)` (truncated at 0 for durations), `lognormal(median, sigma)`, `pareto(scale, shape)`, `weibull(scale, shape)`, `empirical([v1: p1, …])`, `mix([d1: p1, …])`, and for keys `zipf(n, s)`, `uniform_int(a, b)`.
A bare value where a distribution is expected means `const(...)`.

### Sources for numbers
Any numeric literal can carry a source note that goes into the assumptions ledger. The note sits on the
literal itself, not after the statement (`work lognormal(4ms, 0.5) @source(…)` is E0002):
```sim
work lognormal(4ms @source("pgbench r6g.large, 2025 internal"), 0.5)
cost 0.24/h @source("provider pricing page, 2025")
```
Values without `@source` are listed as `author estimate`.

## 3. Placement: zones (v1)

```sim
zone us-east-1a { region us-east }
zone us-east-1b { region us-east }
zone eu-west-1a { region eu-west }

zone_latency {
  same_zone    normal(150us, 30us)
  same_region  normal(800us, 150us)
  us-east <-> eu-west  normal(80ms, 4ms)
}
```
Instances are placed with `in <zone>` or `spread [zones]` for replicas (round-robin over the list). Channels between instances without an explicit `link` take their latency from `zone_latency` (S7.5). Faults can target a whole zone (S11.3).

## 4. Requests (v1)

```sim
request Query { size 512B; response_size 4KB }    // defaults 0B
```
Only needed when message sizes matter (bandwidth).

## 5. Services (v1)

```sim
service api in us-east-1a {
  threads 16                 // held for the whole handler (S5)
  cores 4                    // held only during `work`
  queue fifo limit 1000      // fifo | lifo | priority(field): lower value first, FIFO among equals
  replicas 3 spread [us-east-1a, us-east-1b]   // api[0], api[1], api[2]; `replicas 2 max 8` autoscales (§8)
  cost 0.17/h                // per instance-hour
  request_cost 0.40/1M       // per handled request (managed services); 2.0/1k is per thousand
  state { hits: int = 0 }    // per-instance state; `state persistent { … }` survives crashes
  // since M5: state { cache: map<int, bool> lru 10000 ttl 60s }   (keyed state, S9)

  on Checkout(cart_size: int) {
    ...
  }
}
```
- Without `threads` and `cores` the service is a pure delay with unlimited concurrency.
- `queue … limit N` limits the requests waiting for a *thread* (SEMANTICS §5), so it needs `threads` (E0303 otherwise).
- `queue priority(tier)` orders the requests waiting for a thread by an **int request field** (a handler parameter): lower values first, FIFO among equal values; a request type without the field counts as 0. The key is a field, not an expression, because the queue is decided before any handler code runs.
- **Maps** (since M5): `name: map<int, V> [lru N] [ttl d]` in `state { … }`, V one of int, float, bool, duration. Keys are ints (e.g. a Zipf-distributed request field). `get` returns V's zero (0, 0.0, false) for a missing or expired key; `get` and `put` refresh an entry's recency, `has` doesn't; `ttl` counts from the `put` and is checked lazily (S9.1). Maps start empty, empty again after a crash unless the state is `persistent`, and can't be iterated. Each run reports per map its size, gets, hit ratio, puts, evictions and expirations after warm-up (`statistics.maps`; SQL table `maps`). A map without `lru` is limited to 10 million entries (RT0203).
- A `service` is shorthand for resources + a queue + dispatch (S5).
- **What it is, for diagrams** (since M6, presentation only): `label "Payment provider"` (the name a
  design document shows), `kind K` and `provider "aws:dynamodb"`. `K` is one of `gateway`,
  `load_balancer`, `service`, `worker`, `database`, `cache`, `queue`, `stream`, `object_store`, `cdn`,
  `function`, `search`, `external` or `client` (anything else: E0101). Design documents draw the
  service with that kind's icon in that kind's column, or the provider's icon when its pack is
  installed (OUTPUTS §8). The standard library's profiles carry a kind (`postgres` is a database,
  `redis` a cache, …); a service's own setting wins. These settings are not in the IR: they don't
  change the model's id, so adding them never invalidates runs.
  ```sim
  service pay { label "Payment provider"; kind external; provider "stripe:payments"
    on Charge { sleep lognormal(80ms, 0.4); respond ok } }
  ```
  The same three lines go at the top level of a **process** body (§8), and topics and stores take a
  `label` (§8, §18), all presentation only:
  ```sim
  process payer replicas 2 { label "Payment worker"; kind worker
    while true { let m = receive charges; … } }
  topic trips { partitions 8; label "Trip events" }
  store jobs { limit 10000; label "Ride queue" }
  ```
  Inside a handler or a nested block they are an error that says where they go (E0002).

## 6. Handler statements

| Statement | Meaning | Blocks? | Since |
|---|---|---|---|
| `work <dist>` | Service time on a core | yes | v1 |
| `sleep <dist>` | Wait without a core | yes | v1 |
| `let r = call <target>.<Type>(args) [timeout d] [retries n [backoff dist]] [cancel_on_timeout]` | RPC (S6) | yes | v1 |
| `let rs = all { call …; call … } [timeout d] [cancel_on_timeout]` | Parallel, wait for all; `rs` is one result (S6.7) | yes | v1 |
| `let rs = quorum k { call …; … } [timeout d] [cancel_on_timeout]` | Wait for k successes (k a constant) | yes | v1 |
| `send <target>.<Type>(args)` | Fire-and-forget | no | v1 |
| `respond ok [value]` / `respond error [code]` | Finish, reply to caller | ends | v1 |
| `drop` | Discard (caller sees timeout) | ends | v1 |
| `let x = e` / `x = e` / `state.x = e` | Locals and state | no | v1 |
| `if c { } else { }`, `choose { p => { } … }` | Branching | no | v1 |
| `repeat n { }`, `while c { }` | Loops (gas-limited) | no | v1 |
| `record m v` / `count m` / `log "msg" {k: v}` | Observation (passive, S13.4) | no | v1 |
| `acquire r[key] [timeout d] { … } [else { … }]` | Hold a resource for the block (S4.7); `else` when the queue is full or the timeout fires | yes | M5 |
| `put s(item)` / `let x = get s` / `let n = get s batch N within d` | Store ops (S8); a batch get gives the **number** of items taken | yes | M5 |
| `state.m.get(k)`, `state.m.has(k)`, `state.m.put(k, v)`, `state.m.del(k)` | Map ops (S9); `get`/`has` are expressions, `put`/`del` statements | no | M5 |
| `set x.attr = v [after d]` | Change `replicas`, `threads`, `cores` of a service, or `capacity` of a resource (S10.4) | no | M5 (any handler, `every`, `process`) |

`result` fields: `r.ok`, `r.failed`, `r.timed_out`, `r.code`, `r.value`, `r.latency`, `r.attempts`.
Built-ins: `now`, `self`, `queue_len(x)`, `busy(x)`, `util(x, last: d)` (since M5), `rate_of(Type, last: d)` (since M5, per second), `replicas(x)` (since M5), `rand()`, `sample(dist)` (an int for `uniform_int` and `zipf`, so it can key a message or a map: `publish events(sample(uniform_int(1, 1000000)))`; a number otherwise). `req.id` and `req.age` are planned.

A handler that can end without `respond` or `drop` is a compile error (E0310).

## 7. Groups and links (v1)

```sim
group dbs = db[*] balance least_loaded     // round_robin | random | least_loaded | weighted([..]) | hash(field)
// Calling a replicated service by its bare name (`call api.X`) uses the implicit group `api[*] balance round_robin`.

link api <-> db { latency normal(1ms, 0.2ms); bandwidth 1Gbps; loss 0.001; fifo }
link lb -> api[*] { latency 200us }
default link { latency 500us }             // fallback after zone_latency (S7.5)
```

`balance hash(user)` routes on an **int request field** with rendezvous hashing: one key always reaches the same member while it's up, and when a member is down only its keys move (to the member with the next-highest score). Requests without the field hash as 0.

## 8. Explicit resources, stores, processes (v1.1)

Built in M5 (examples: `examples/order_pipeline.sim`, `examples/autoscale.sim`):

- **Resources** need a `capacity`; the queue is `fifo` (default) or `lifo` with an optional `limit`. A keyed resource (`[key: int]`) is an independent resource per key, created on first use (S4.8). `acquire` holds one unit for its block; the VM also releases it when the block ends early (`respond`, `drop`), the holder crashes or is cancelled (S4.7). `set pool.capacity = n` changes an unkeyed resource.
- **Stores** need a `limit`; `on_full drop` (default) loses the item, `on_full block` makes `put` wait; `label "…"` names the store in design documents. Items are ints. `get s` waits for one item and gives it; `get s batch N within d` gives the number of items taken: N as soon as there are N, otherwise whatever is there (at least 1) once `d` has passed since the get started. `get … timeout` is planned.
- **`process name [replicas N] [in zone | spread [zones]] [cost 0.10/h] { … }`** starts with the run, and again when its instance restarts after a crash. `cost` prices each replica per instance-hour, like a service's (since M6). Its body can't `respond` or `drop`; it ends by itself, or loops with `while true`. Top-level `label "…"`, `kind K` and `provider "…"` lines in the body describe it for design documents (§5; a process is drawn as a `worker` unless its `kind` says otherwise).
- **`every Δ { … }`** runs at Δ, 2Δ, … (S10.3). Like a process body it doesn't respond.
- **`util(api, last: d)`**: time-weighted utilization of the service's cores (or threads if it has no cores) over the last `d`, summed over its active replicas: Σ busy ÷ Σ capacity. **`rate_of(T, last: d)`**: arrivals of request type T per second. **`replicas(api)`**: active replicas. All three read exact windows, not samples.
- **Autoscaling**: `replicas N max M` creates M instances, N active. `set api.replicas = n [after d]` activates spares with fresh state (lowest index first) or drains the highest ones out of rotation (they finish what they have), never below 1. `cost.per_hour` counts each replica while it's active (statistics `instances.*.active_fraction`).
- Control code (every ticks, process starts) is not traffic: it's left out of request statistics, SLOs and `root_types`.

```sim
resource pg_pool capacity 20 queue fifo limit 200
resource row_lock[key: int] capacity 1           // one lock per key (S4.8)

store orders { limit 10000; on_full drop }       // drop | block

service checkout {
  threads 64
  on Place(item: int) {
    acquire row_lock[item] timeout 20ms { work 2ms } else { respond error 409 }
    put orders(item)
    respond ok
  }
}

process consumer replicas 4 in us-east-1a {
  while true {
    let batch = get orders batch 50 within 10ms
    work 1ms * batch.len
  }
}

every 15s {
  if util(api, last: 1m) > 0.7 { set api.replicas = replicas(api) + 1 after 90s }
}
```

## 9. Workloads (v1)

```sim
workload users from us-east-1a {
  arrivals poisson(RATE)            // poisson | constant | bursty(on, off, period) | diurnal(peak, trough, period)
  // or: closed users 200 think exp(1s)
  send Checkout(cart_size: uniform_int(1, 10)) to api
  between 0s and 60s
}
```

## 10. Faults (v1)

```sim
fault {
  at 20s crash db[1] for 5s                       // S11.1
  at 25s crash zone us-east-1b for 60s            // S11.3
  at 30s partition {api} | {db} for 2s            // S11.4
  at 40s slow link api->db x5 for 10s             // S11.5
  at 45s slow db x3 for 10s                       // gray failure: its work and sleeps take 3× (S11.7)
  at 50s errors 5% on db for 10s                  // gray failure: 5% of its requests fail at once (S11.7)
  at 50s set db.cores = 2 for 10s                 // restores afterwards
}
```

## 11. SLOs (v1)

```sim
slo Checkout {
  p99 < 100ms
  availability > 99.9%
  throughput > 500/s
}
slo Checkout during az_loss { availability > 99% }     // scenario-specific target
slo Checkout during peak, peak_az_loss { p99 < 300ms }  // one target for several scenarios
```
Verdicts: `pass`, `fail`, or `inconclusive` (the CI straddles the target). Output: [OUTPUTS.md](OUTPUTS.html) §3.

### Budgets (since M5)

```sim
budget { cost < 2000/month }                   // or <=; any amount per time (/h, /day, /month)
budget during launch { cost < 5000/month }     // replaces the base budget in that scenario
budget during peak, peak_az_loss { cost < 4000/month }   // one budget for several scenarios
```
- Cost is measured, not declared: Σ over instances of the hourly price × the time each was active after the warm-up (spare replicas of an autoscaled service cost nothing until they join), plus Σ requests handled × the per-request price, expressed per hour (SEMANTICS §15). Library profiles are priced (per vCPU or per worker).
- Every run of a priced model reports the cost per month and, with a budget, a verdict: `met` / `violated` for one run, and `met` / `violated` / `uncertain` on the cost's 95% interval for replications (like SLOs). Findings flag a broken budget (high), an uncertain one (medium), and a service taking ≥ 20% of the cost at < 30% utilization while every SLO is met (low: a candidate to shrink).
- `check` estimates the cost before running (active instances × price + estimated requests × per-request price) and warns `W0608` when the estimate alone reaches the budget.
- One base budget and at most one per scenario (E0102, checked for every scenario, not only the one being run); a scenario no `budget during` names gets the base budget, so a combined scenario (a peak with a zone loss) must be listed with the peak if it may cost as much. Unknown scenario names are E0105 (for SLOs too). The only metric is `cost` with `<` or `<=` (E0404, E0002).

## 12. Scenarios (v1)

```sim
scenario normal {}                                       // = base model
scenario peak    { set RATE = 2400/s }
scenario az_loss { fault { at 30s crash zone us-east-1a for 60s } }
scenario slow_db { set db_cores = 2; fault { at 10s slow link api->db x3 for 20s } }
```
A scenario may `set` params/consts, add `fault`s, and add or replace `workload`s. Runs choose one with `scenario: "peak"`; default is the base model.

## 13. Experiments (since M5)

An experiment file contains only an `experiment` block (examples: `examples/experiments/`):

```sim
experiment checkout_design {
  variants {
    A  = "single_db.sim"                          // paths relative to this file
    B  = "read_replicas.sim"
    C  = "cache_aside.sim"
    C9 = "cache_aside.sim" with { HIT_RATIO = 0.9 }   // overrides: consts or params, any expression
  }
  scenarios { normal; peak; az_loss }      // "normal" = the model as written, unless it declares one
  metrics   { Checkout.p99; Checkout.availability; cost.per_hour }
  seeds auto                               // or a number of replications
  baseline A                               // default: the first variant
  horizon 30s                              // optional: overrides every model's horizon
  sensitivity 20% on assumptions           // optional tornado analysis
}
```
- Parameter sweeps: `variants { grid { RATE in [500/s, 1000/s, 1500/s]; db_cores in [4, 8] } of "base.sim" }` gives one variant per combination, named `RATE=500/s,db_cores=4`. Grids and named variants can be mixed.
- Metrics: `Type.p50 | p90 | p99 | p999 | mean | availability | throughput` of a request type, and `cost.per_hour` / `cost.per_month` (the cost the runs measured, with its interval, paired by replication).
- `budget 2000/month` sets the decision's budget: every cell's cost is judged against it (on its interval), whatever the models declare; without it, each model's own `budget` applies. `budget during on_sale, on_sale_az 4000/month` replaces it in those scenarios (spec: `"scenario_budgets_per_month": {"on_sale": 4000}`).
- `time_share { on_sale 10% }` says how much of a month the system spends in a scenario (spec: `"time_share": {"on_sale": 0.1}`); the first scenario takes the rest, and scenarios without a share (failure checks such as a zone loss) weigh nothing. The recommendation ranks variants by this blended monthly cost: a design priced per request can be cheapest normally and dearest during a peak. Without shares it ranks by the first scenario's cost and adds a `note` when a variant costs over 20% more in another scenario.
- The scorecard's `recommendation` names the cheapest variant that meets every SLO and the budget in every scenario, lists the other feasible ones (`feasible_variants`), the cost of each variant (`costs`: blended and per scenario, `cost_basis` says how), what each rejected variant misses, and the *undecided* ones: variants whose only problems are `uncertain` verdicts (an interval straddles a limit). When an undecided variant could change the answer, `next_step` says to rerun with more seeds. When none fits it names the closest (fewest violations, then fewest uncertain verdicts, then cheapest). The ADR shows it as a "Recommendation" ahead of the Decision, which stays the author's.
- With `seeds auto`, each cell adds replications (up to 20) while an SLO or budget verdict is still `uncertain` (OUTPUTS §3).
- Overrides apply before the scenario, so a scenario's own `set` wins. They change the model, so each variant has its own `model_id`.
- Sensitivity perturbs every numeric const and param of the baseline (except those the variant overrides or the grid sweeps) by ±the given fraction, one at a time. Name the numbers you want analysed (`const DB_TIME = 5ms`); inline literals and distribution-valued consts aren't perturbed.
- Every cell runs replications with the same seeds, so designs are compared on the same requests (common random numbers); differences are reported with paired 95% intervals (OUTPUTS.md §8).

## 14. Observation and stopping (v1)

Always-on metrics: SEMANTICS §15. Extras:
```sim
observe {
  histogram cart_latency      // filled by `record cart_latency …`; `counter x` by `count x`
}
```
- Every store is measured without asking: how long items wait between `put` and `get` (mean, p50, p99, max), its length over time, and what is still in it at the end (OUTPUTS §3 `queues`). That is how a design that defers work (an outbox, a job queue) shows its cost.
- *Planned, not built yet* (E0001): `gauge x = queue_len(db) every 100ms` in `observe`, and `stop when completed(Checkout) >= 100000`.

## 15. Profiles (v1; standard library since M5)

```sim
profile postgres(pool: int = 20,
                 q: dist<duration> = lognormal(4ms, 0.5) @source("<benchmark ref>")) {
  threads pool
  queue fifo limit 500
  cost 0.24/h @source("<pricing page, date>")
  on Query { work q; respond ok }
}
service db = postgres(pool: 40) in us-east-1a
```
- Arguments are checked against the declared parameter types at the call (E0301), unknown names are E0101.
- A body after the call adds or replaces items and handlers: `service cache = redis() { state { … }; on Get(key: int) { … } }`.
  The body sees the profile's parameters with their bound values, so an added handler can reuse them:
  `service geo = redis() { on GeoAdd { work set; respond ok } }` (since M6). A model `const` or `param`
  of the same name wins in the model's own code, so adding a profile never changes what a name meant.
- **Inheritance** (since M6): `profile ha_db extends postgres(vcpus: 8, pool: 80) { replicas 2; detect 30s }`
  applies the base profile's body first, then its own. A derived profile may declare no parameters of
  its own; when it does, its arguments to the base may use them (`profile sized(size: int = 2) extends
  postgres(vcpus: size * 2)`). Callers may pass the base's parameters too, and win over what `extends`
  passes. Chains may be up to 16 deep; a loop is E0108. The echo lists each service's chain
  (`profiles`, nearest first) and its arguments in plain units (`args`).
- **Traits** (since M6): `trait guarded(limit: rate = 500/s) { rate_limit limit; detect 5s }` is a
  body any service can take: `service api: guarded(limit: 2000/s), big = app() { … }`. The order is the
  profile chain, then the traits left to right, then the service's own body (the last setting wins).
  Traits may add handlers. Libraries may declare traits.
- **Presentation**: `label "…"`, `kind`, `provider "…"`, `family "…"` and `about "…"` describe a part
  for diagrams and catalogs; they never reach the IR.
- **The catalog** (since M6): `import "catalog"` gives priced, ready-made parts built this way
  (`general_4vcpu`, `postgres_8vcpu_ha`, `redis_small`, `dynamodb_like`, `payment_api`, `llm_api`, …),
  each with a `label`, `family` and `about`. The sandbox's palette is the same list.
- **Standard library** (`core/compiler/stdlib/profiles.sim`, compiled into the core): `postgres(pool, vcpus, query, write, vcpu_cost)` and `mysql(…)` with `Query`/`Write`, priced per vCPU; `redis(get, set, cost)` with `Get`/`Set` on one core; `nginx(workers, connections, proxy, worker_cost)` with `Request`, priced per worker (the proxy's own CPU: give it your routing in a body); `kafka_partition(append, fetch, cost)` with `Produce`/`Fetch`; `s3_like(get, put, cost)` with `GetObject`/`PutObject`, priced per request. A profile of the same name in the model replaces the library's. The library's numbers are rough defaults, not measurements: each says so in its `@source`, so they show up as assumptions to calibrate.

## 16. Resilience (since M6)

```sim
breaker pay_breaker { failure_rate 50%; window 10s; min_calls 20; open 30s }
service api { rate_limit 1000/s burst 200          // token bucket per instance; over it: error 429
  on Buy { let p = call pay.Charge() timeout 1s breaker pay_breaker } }
service pay { replicas 3; detect 10s }                // balancers notice a crash (or a restart) 10 s late
```
- **Circuit breaker** (S16.1): one state per breaker and calling instance. Closed: outcomes of the last `window` are counted (a timeout counts as a failure); once at least `min_calls` were made and `failure_rate` of them failed, it opens. Open: calls fail at once with error 503, without being sent. After `open`, one probe goes through: success closes it, failure opens it again. Runs report per breaker and caller how often it opened, for how long, and the calls it refused (`resilience`, SQL `breakers`, a `resilience` finding).
- **Rate limit** (S16.2): `rate_limit R [burst B]` on a service gives each instance a token bucket (default burst: one second's worth); requests that find it empty get error 429 at once.
- **Failure detection** (S11.6): with `detect D`, balancers keep sending to a crashed replica for D (those requests are lost: callers time out) and bring a restarted one back only after D. Without it they know at once.
- **Bulkheads and load shedding** are already in the language: a `resource` pool per dependency used with `acquire … timeout` (a bulkhead), `queue fifo limit N` (shedding), priority queues. The `resilience` library (§20) names common breaker settings.

## 17. Replicated data (since M6)

An abstract, replicated keyed dataset: it tracks *versions*, not values, so it answers the correctness questions a design turns on (stale reads, lost writes, writes refused during a failover) without modelling a particular database. Data operations are logical and take no simulated time; model speed and capacity with calls as usual.

```sim
data orders on db {                     // one copy per replica of db
  writes leader sync 1                  // or: writes leader (async) | writes quorum 2
  reads any                             // or: reads leader | reads quorum 2
  replication exp(50ms)                 // delay to the copies a write didn't wait for
  failover 10s                          // leader mode: time to elect a new leader
}
service api { on Place(order: int) { let w = call db.Write() timeout 200ms   // speed: a call
                                     let d = write orders[order]               // semantics: a version
                                     if d.failed { respond error 503 }
                                     respond ok }
              on View(order: int) { let r = read orders[order]
                                    if r.stale { count stale_views }
                                    respond ok } }
```
- **Writes** (S17.2): `leader`: the leader takes every write, the first `sync` live followers confirm it before it is acknowledged, the others get it after a `replication` delay. `quorum N`: N live copies confirm, the rest follow. A write fails (`d.failed`, code 502) without a leader or with too few copies up.
- **Reads** (S17.3): `any` reads one live copy (the local one when the code runs on a replica), `leader` the leader, `quorum N` the newest of N copies. `r.stale` says an acknowledged write newer than what was read exists; `r.staleness` is the time since the newest write it missed.
- **Failover** (S17.4): when the leader's instance crashes, writes fail until `failover` has passed; then the live copy with the most acknowledged writes leads, and acknowledged writes it never received are **lost** (counted). A copy in flight from a crashed leader never arrives. Followers and restarted replicas catch up to the new leader.
- Runs report per dataset reads, stale reads and staleness, writes, failed and lost writes, failovers and time without a leader (`data`, SQL `data`, `data` findings). Partitions don't affect copies (only crashes do).

## 18. Topics and subscriptions (since M6)

```sim
topic events { partitions 8; label "Order events" }               // a key picks the partition; label: §5
subscription billing on events { visibility 30s; max_deliveries 5; ordered true }
service api { on Order(id: int) { publish events(id); respond ok } }
process biller replicas 4 { while true { let m = receive billing    // waits; m is a handle
                                         let p = call pay.Charge() timeout 2s
                                         if p.ok { ack m } else { nack m } } }
```
- Each subscription is a consumer group that gets every message, **at least once** (S18): a received message is in flight until `ack`; if its `visibility` passes first (the consumer crashed, hung or was too slow) or it is `nack`ed, it is delivered again (a **duplicate**), and after `max_deliveries` it goes to the **dead letters**.
- `ordered` (default): at most one message in flight per partition, so order holds per key and partitions bound parallelism; `ordered false` delivers in parallel.
- Runs report per subscription: published, delivered, duplicates, acknowledged, dead letters, lag (publish → first delivery), end-to-end time (publish → ack), and the backlog at the end (`topics`, SQL `subscriptions`, `messaging` findings).

## 19. Checks, asserts and fuzzing (since M6)

```sim
assert balance >= 0 "no overdraft"             // a statement: a false condition is recorded, the run goes on
check correctness {                            // must hold in every run
  lost_writes(orders) == 0                     // data: lost_writes, failed_writes, stale_reads, stale_share, failed_reads
  duplicates(billing) == 0                     // subscriptions: duplicates, dead_letters, backlog
  assertions == 0                              // every failed assert
}
```
- A `check` holds in a set of replications only if it holds in each; the summary says in how many it failed and the first one (`checks`, SQL `checks`, a high `check` finding). Failed asserts are reported with their count, the first time and the request that failed it (`assertions`).
- **Fuzzing** (`simrun_fuzz`, `ops.fuzz`): many runs, each with a random fault schedule drawn from the model's topology (crashes, zone losses, partitions, slow links and services, error bursts). The first run that breaks a check or an assert is shrunk to the fewest faults that still fail it and returned as a counterexample: a `fault { … }` block, the seed, and a run with a request trace. A clean result is evidence for the schedules tried, not a proof.

## 20. Libraries (since M6)

```sim
import "managed"            // built in: kv_store, queue_service, cdn, function (priced per request)
import "resilience"         // built in: standard_breaker, fast_breaker, tolerant_breaker
import "lib/payments.sim"   // a file next to the model, or in a directory of SIMRUN_PATH
service table = kv_store(limit: 5000/s)
```
- A library is a `.sim` file of reusable declarations: `profile`, `const`, `breaker` and `import` (others are E0303). Profiles of the model replace a library's of the same name. Every library is attached once, after the standard library; diagnostics point into the library file.
- `import "name"` looks for a built-in library, then `name.sim` next to the model and in each directory of `SIMRUN_PATH` (`;`-separated on Windows, `:` elsewhere); a missing one is E0107. Built-in libraries are readable as `simrun://stdlib/<name>`.
- Write numbers in libraries with `@source`: a team library of measured profiles (`@source("payments dashboard, Q3 p50")`) is how designs get calibrated numbers instead of defaults.

## 21. Components (since M6)

A component is a part drawn once and placed many times: a shop per region, a cell, a tenant.

```sim
component Shop(zone: zone = zone-a, size: int = 2) {
  label "Shop"
  service api in zone { replicas size; threads 64
    on Checkout { let r = call db.Write(); respond ok } }
  service db = postgres_4vcpu() in zone
  expose api.Checkout              // or `expose api`: every operation api handles
}
component eu = Shop(zone: zone-b, size: 3) { label "Europe" }
component us = Shop()
service gateway { on Checkout { let r = call eu.Checkout(); respond ok } }
workload w { arrivals poisson(100/s); send Checkout to us }
scenario eu_db_down { fault { at 20s crash eu.db for 15s } }   // `crash eu`: every member of eu
```

- **Members:** a component holds services, processes, consts, resources, stores, groups, links, data,
  topics, subscriptions, `every` blocks, ports and wiring (§22), and instances of other components.
  Zones, requests, workloads, faults, scenarios, SLOs, profiles and traits stay at the top level (E0111).
- **Names:** each instance's members are named `<instance>.<member>` (`eu.api`, `eu.api[1]`;
  nested: `eu.cell.api`). Inside the component, members use their short names.
- **Parameters:** they become consts named `<instance>.<param>` (any expression: sizes, durations,
  distributions). A `zone` parameter is written in place: `in zone`, `spread [zone]`.
- **From outside:** `call eu.Checkout()` and `send Checkout to eu` reach the member the component
  exposes for that operation. Calling a member directly (`call eu.db.Query()`), or an operation it
  doesn't expose, is E0110. Faults, links, groups, `set` and expressions may name members
  (`crash eu.db`, `link eu.api -> us.db`, `util(eu.api)`, `set eu.api.threads = 8`).
- **Errors:** an unknown component or member is E0101, a duplicate E0102, a component that contains
  itself (or nests more than 8 deep) E0109. Errors inside an instance point at the definition.
- **It compiles away:** a pass before const evaluation copies each instance's declarations, so the IR
  is exactly that of the hand-written twin. The echo gives each service its `scope` and `definition`,
  and a `components` list: each instance's label, members, exposed operations and arguments.

## 22. Interfaces (since M6)

An interface names operations (request types and their fields). Services and components promise them
with `implements`; a *port* (`uses`) is a dependency typed by one, and `wire` says what it reaches.

```sim
interface Payments { Charge(amount: int); Refund(id: int) }
service stripe implements Payments { on Charge(amount: int) { … } on Refund(id: int) { … } }
service adyen implements Payments { … }

service orders { uses pay: Payments = stripe       // a default
  on Checkout { let r = call pay.Charge(amount: 30); respond ok } }
wire orders.pay = adyen                             // overrides the default

component Shop {
  uses pay: Payments                               // the component's port
  service orders { uses pay: Payments  on Checkout { let r = call pay.Charge(amount: 30); respond ok } }
  wire orders.pay = pay
  expose orders
}
component eu = Shop() { wire pay = adyen }         // wired per instance
```

- A call through a port is a call to what it is wired to (resolved before expansion: the IR, the
  echo and journeys show the real callee). Inside a component, members may also call the component's
  ports directly.
- A port may be wired to a service that `implements` the interface, to a component instance whose
  component does (through what it exposes), or to a port of the enclosing component.
- `implements` counts the service's handlers, its traits' and its profile chain's: `service db
  implements Sql = postgres()` works. Interface operations without fields may drop the parentheses.
- **Errors:** a missing operation or different fields is E0112; a call to an operation the interface
  lacks, wiring to something that doesn't implement it (or into a component), or a `wire` for a port
  that doesn't exist is E0113; an unwired port is E0114. Ports go on services and components, not on
  profiles or traits (E0303).
- The echo lists `interfaces` (operations, fields, `implemented_by`), and each service's `implements`
  and `uses` (port → interface and target).

## 23. Complete example: retry storm

```sim
sim "retry-storm" { horizon 120s; warmup 10s; seed 7 }

param max_retries: int = 3

service gw { threads 200
  on Get { let r = call backend.Read() timeout 100ms retries max_retries backoff exp(20ms)
           if r.ok { respond ok } else { respond error } } }

service backend { threads 64; cores 8; queue fifo limit 2000
  on Read { work lognormal(6ms, 0.4); respond ok } }

link gw <-> backend { latency 1ms }

workload clients { arrivals poisson(1100/s); send Get to gw }

fault { at 40s set backend.cores = 4 for 10s }

slo Get { p99 < 200ms; availability > 99% }
scenario no_retries { set max_retries = 0 }
```
Question: *does the system recover after t=50s with `max_retries=3`? And in scenario `no_retries`?* This is metastable failure, hard to reason about without a simulation.

## 24. Grammar sketch (EBNF, abridged)

```
file      = { item } ;
item      = sim | import | const | param | zone | zone_latency | profile | trait | request
          | service | resource | store | process | every | group | link | default_link
          | workload | fault | slo | scenario | observe | stop | experiment
          | component | instance | interface | wire ;
profile   = "profile" ident [ "(" params ")" ] [ "extends" call_expr ] "{" { svc_item } "}" ;
trait     = "trait" ident [ "(" params ")" ] "{" { svc_item } "}" ;
service   = "service" ident [ ":" call_expr { "," call_expr } ] [ "implements" idents ]
            [ "=" call_expr ] [ placement ] [ "{" { svc_item } "}" ] ;
component = "component" ident [ "(" params ")" ] [ "implements" idents ]
            "{" { "label" string | "about" string | "uses" port | "expose" ident [ "." ident ] | item } "}" ;
instance  = "component" ident "=" call_expr [ "{" { "label" string | "about" string | wire } "}" ] ;
interface = "interface" ident "{" { ident [ "(" params ")" ] [";"] } "}" ;
port      = ident ":" ident [ "=" dotted ] ;
wire      = "wire" [ ident "." ] ident "=" dotted ;
dotted    = ident { "." ident } ;
placement = "in" ident ;
svc_item  = "threads" expr | "cores" expr | "queue" qdisc [ "limit" expr ]
          | "replicas" expr [ "max" expr ] [ "spread" "[" idents "]" ] | "cost" expr | "request_cost" expr
          | "detect" expr | "rate_limit" expr [ "burst" expr ] | "uses" port
          | "label" string | "kind" ident | "provider" string | "family" string | "about" string
          | [ "persistent" ] "state" "{" { field } "}" | handler ;
process   = "process" ident { "replicas" expr | placement | "spread" "[" idents "]" }
            "{" { "label" string | "kind" ident | "provider" string | stmt [";"] } "}" ;
store     = "store" ident "{" { "limit" expr | "on_full" ident | "label" string } "}" ;
handler   = "on" ident [ "(" params ")" ] block ;
block     = "{" { stmt [";"] } "}" ;
stmt      = "work" expr | "sleep" expr | "let" ident "=" expr | lvalue "=" expr
          | "respond" ("ok"|"error") [ expr ] | "drop" | "send" target | call
          | "if" expr block [ "else" block ] | "choose" "{" { expr "=>" block } "}"
          | "repeat" expr block | "while" expr block
          | "acquire" target_res [ "timeout" expr ] block [ "else" block ]
          | "put" ident "(" expr ")" | "set" lvalue "=" expr [ "after" expr ]
          | "record" ident expr | "count" ident | "log" string [ object ] | expr ;
call      = "call" target [ "timeout" expr ] [ "retries" expr [ "backoff" expr ] ]
            [ "cancel_on_timeout" ] ;
fanout    = "let" ident "=" ( "all" | "quorum" expr ) "{" { "call" target [";"] } "}"
            [ "timeout" expr ] [ "cancel_on_timeout" ] ;
target    = dotted [ "[" (int|"*") "]" ] "." ident "(" [ args ] ")" ;   (* eu.Checkout, eu.db[1] in faults *)
slo       = "slo" ident [ "during" ident ] "{" { metric cmp expr } "}" ;
scenario  = "scenario" ident "{" { "set" ident "=" expr | fault | workload } "}" ;
number    = literal [ "@source" "(" string ")" ] ;
```
The full grammar will live in `core/dsl/grammar.ebnf` and be exposed as an MCP resource.

{% endraw %}
