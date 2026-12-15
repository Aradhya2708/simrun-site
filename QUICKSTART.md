---
title: "SimRUN quickstart (for agents and humans)"
---
{% raw %}
# SimRUN quickstart (for agents and humans)

One page: the workflow, the five patterns you need most, and how to read results. Full language: [LANGUAGE.md](LANGUAGE.html); meaning of every construct: [SEMANTICS.md](SEMANTICS.html).

## Workflow

Designing a system *for someone*? Start with `simrun_intake` (it tells you what to ask them) and end with `simrun_design` (the document to show them); the prompt `design_system` walks through it (AGENTS.md §5). The steps below are the middle part.

1. **Write** a `.sim` model: services, links, a workload, SLOs, and a failure scenario.
2. **Check** it (`simrun_check`, `simrun check`). Fix errors; each diagnostic has a code, a location and usually a `help`. Then read the **echo**: the topology and request flows the compiler understood. If they're not the system you meant, the model is wrong even if it compiles. `W0602` means an instance looks saturated before you even run.
3. **Run** with replications (`simrun_run` defaults to `"auto"`; CLI: `--replications auto`). One run has no confidence intervals.
4. **Read** the summary: SLO verdicts (`met` / `violated` / `uncertain`), phases around faults, entities, findings `F1…` (each with evidence and an SQL query). Dig deeper with `simrun_query`, `simrun_sql` and `simrun_view`.
5. **Compare designs** with an experiment (`simrun_experiment`, `simrun experiment file.sim`): variants × scenarios → a scorecard with paired verdicts (better / worse / no clear difference), regimes, knees of sweeps and a sensitivity analysis, plus an ADR skeleton. Same seeds for every design ⇒ the same requests (common random numbers), so differences are real effects, not noise. Use `with { NAME = value }` overrides or `grid { … }` sweeps instead of copying models.

Units in `.sim`: durations `ms`, `s`, `us`; rates `/s`; sizes `KB`, `MB`. Durations in MCP arguments are strings (`"60s"`). In stored data, `*_ms` columns are milliseconds.

## Five patterns

**A service and a workload**

```sim
sim "shop" { horizon 60s; warmup 5s; seed 1 }

service api { threads 64; cores 4
  on Checkout { work exp(2ms); respond ok } }

workload users { arrivals poisson(800/s); send Checkout to api }
slo Checkout { p99 < 50ms; availability > 99.9% }
```

**Calls with timeouts and retries** (callers need a link or zones to reach the callee)

```sim
service api { threads 64
  on Checkout {
    let r = call db.Query() timeout 50ms retries 2 backoff exp(20ms)
    if r.ok { respond ok } else { respond error 503 } } }
service db { threads 32; cores 8; queue fifo limit 500
  on Query { work lognormal(5ms, 0.6); respond ok } }
link api <-> db { latency 1ms }
```

**Replicas, zones and a zone failure**

```sim
zone a { region east }  zone b { region east }
zone_latency { same_zone normal(150us, 30us); same_region normal(800us, 150us) }
service api { threads 64; replicas 2 spread [a, b]
  on Checkout { let r = call db.Query() timeout 50ms; if r.ok { respond ok } else { respond error } } }
service db in a { cores 8; on Query { work exp(4ms); respond ok } }
scenario zone_loss { fault { at 20s crash zone a for 30s } }
```

**Fan-out** (`all` or `quorum k`, one result, one timeout)

```sim
let rs = quorum 2 { call r1.Write(); call r2.Write(); call r3.Write() } timeout 100ms
if rs.ok { respond ok } else { respond error }
```

**Params and scenarios** (compare variants without copying the model)

```sim
param max_retries: int = 3
scenario no_retries { set max_retries = 0 }
fault { at 40s set backend.cores = 4 for 10s }
```

## More patterns

**Library components** (defaults at `simrun://stdlib/profiles`; arguments override them, a body adds handlers)

```sim
service db = postgres(pool: 40, vcpus: 8)            // handles Query and Write
service cache = redis() {                            // Get/Set on one core, plus your own state
  state { pages: map<int, bool> lru 5000 ttl 10min }
  on Get(product: int) { work exp(30us); if state.pages.get(product) { respond ok }; respond error 404 }
  on Set(product: int) { work exp(40us); state.pages.put(product, true); respond ok } }
```
Keys come from request fields, e.g. `send View(product: zipf(50000, 0.9)) to api`; the run reports each map's hit ratio.

**Priority and affinity**: `queue priority(tier)` serves lower `tier` first; `group shards = db[*] balance hash(user)` keeps each user on one shard.

**Queues, workers, pools and locks**

```sim
store orders { limit 20000; on_full drop }           // or on_full block: put waits
resource db_pool capacity 8 queue fifo limit 100
resource account[id: int] capacity 1                 // one lock per account
service api { threads 64; on Place(account: int) { put orders(account); respond ok } }
process worker replicas 4 {
  while true {
    let n = get orders batch 20 within 50ms          // n = how many it took
    acquire db_pool timeout 200ms { sleep 2ms + 0.4ms * n } else { count pool_timeouts }
  } }
```

**Autoscaling** (control loops read exact windows)

```sim
service api { cores 2; replicas 2 max 8; on Get { work exp(4ms); respond ok } }
every 10s {
  if util(api, last: 30s) > 0.7 { set api.replicas = replicas(api) + 1 after 30s }
  if util(api, last: 30s) < 0.3 { set api.replicas = replicas(api) - 1 }
}
```
Also `rate_of(Get, last: 1m)` (per second) and `set db.cores = 8 after 5s`. Cost counts each replica only while it's active.

**Budget and users** (load from people, prices on everything, a budget checked like an SLO)

```sim
const USERS = 50000
workload shoppers { arrivals poisson(users(USERS, 40/day, peak: 3)); send Checkout to api }
service api { threads 64; cores 4; replicas 2; cost 0.17/h; on Checkout { work exp(3ms); respond ok } }
budget { cost < 900/month }
scenario launch { set USERS = 200000 }
budget during launch { cost < 2500/month }      // replaces the base one; list several: during a, b
```
`users(count, per_user, peak: f)` is a rate (here 50,000 × 40 a day × 3 ≈ 69/s). Amounts are in your currency; `/h`, `/day`, `/month` (730 h) all work, and per-request prices use `request_cost 0.40/1M` (per million) or `2.0/1k` (per thousand). Every run reports the cost per month and the budget verdict (with an interval over replications); `check` warns `W0608` when the estimate alone already breaks the budget. A scenario no `budget during` lists gets the base budget, so list combined scenarios too (`during launch, launch_az_loss`). In experiments, `budget 2000/month` (file) or `"budget_per_month"` (spec) judges every variant, `budget during launch 5000/month` (`"scenario_budgets_per_month"`) a peak, and `time_share { launch 5% }` (`"time_share"`) how long peaks last; the scorecard's `recommendation` names the cheapest variant (by that blended monthly cost) meeting every SLO and the budget in every scenario. Variants it calls `undecided` have uncertain verdicts: follow its `next_step` (more seeds). For the whole loop, use the MCP prompt `design_within_budget`.

**Correctness: replicated data, events and checks** (what must never happen, and a fuzzer that tries to make it happen)

```sim
data orders on db { writes leader sync 1; reads any; replication exp(50ms); failover 10s }
topic events { partitions 8 }
subscription billing on events { visibility 30s; max_deliveries 5 }
service api { on Place(order: int) { let d = write orders[order]
                                     if d.failed { respond error 503 }
                                     publish events(order)
                                     respond ok } }
process biller replicas 4 { while true { let m = receive billing
                                         sleep exp(20ms)
                                         ack m } }
check correctness { lost_writes(orders) == 0; duplicates(billing) == 0 }
```
Reads say `r.stale`; runs report stale reads, lost and failed writes, duplicates, dead letters and whether each check held. `simrun_fuzz` throws random faults at the model and returns the smallest fault schedule that breaks a check. Resilience: `breaker b { … }` with `call … breaker b`, `rate_limit 1000/s`, `detect 10s`; gray failures: `errors 5% on db`, `slow db x3` (LANGUAGE §16–§19). Reusable parts: `import "managed"` (kv_store, queue_service, cdn, function), `import "resilience"`, or your own `import "lib/x.sim"` (§20).

**A primary database with a standby** (writes to one copy; the other takes them only on failover)

```sim
import "catalog"
service db = postgres_8vcpu_ha() { replicas 2 spread [zone-a, zone-b] }   // db[0] primary, db[1] standby
group db_primary = db[*] balance weighted([1000, 1])   // writes: db[0]; db[1] while db[0] is down
data orders on db { writes leader sync 1; reads any; replication exp(20ms); failover 30s }
service api in zone-a {
  on Place(order: int) { let w = call db_primary.Write() timeout 200ms
                         if w.failed { respond error 503 }
                         let d = write orders[order]
                         if d.failed { respond error 503 }
                         respond ok }
  on View(order: int) { let r = call db.Query() timeout 200ms
                        respond ok } }                    // reads: either copy (round robin)
```
A bare `call db.Write()` on a replicated service uses the implicit group `db[*] balance round_robin`, so
writes alternate between the copies. That is what the catalog's `postgres_8vcpu_ha` (`replicas 2`,
`detect 30s`) does on its own: both copies take reads **and** writes, so it has twice the write capacity
of a real primary with a standby. Route writes through a group like `db_primary`: a weighted group draws
only over the members that are up, so the standby takes writes while the primary is down (after `detect`).
Zero weights aren't accepted, hence `1000:1` (one write in a thousand reaches the standby: no difference
to capacity). The calls model speed; the `data` block models what the failover means (writes refused for
`failover`, acknowledged writes lost with async replication). Crash the primary alone with
`fault { at 30s crash db[0] for 60s }`.

## Bigger designs

Ready-made parts, reuse, and swappable dependencies (LANGUAGE §15, §21, §22). All of it compiles away:
the run is the same as writing everything out.

```sim
import "catalog"                                   // priced parts: postgres_4vcpu, redis_small, payment_api, …
profile orders_db extends postgres_4vcpu(pool: 60) { detect 20s }
trait guarded(limit: rate = 500/s) { rate_limit limit }

interface Payments { Charge(amount: int) }
service stripe implements Payments = payment_api() in zone-a { on Charge(amount: int) { sleep lognormal(latency, 0.4); respond ok } }
service adyen implements Payments = payment_api(latency: 220ms) in zone-a { on Charge(amount: int) { sleep lognormal(latency, 0.4); respond ok } }

component Shop(zone: zone = zone-a, size: int = 2) {
  uses pay: Payments                                // wired where it is placed
  service api: guarded in zone { replicas size; threads 64
    on Checkout { let o = call db.Write(); let p = call pay.Charge(amount: 30); respond ok } }
  service db = orders_db() in zone
  expose api.Checkout
}
component eu = Shop(zone: zone-a, size: 3) { wire pay = adyen }
component us = Shop(zone: zone-b) { wire pay = stripe }
workload eu_load { arrivals poisson(200/s); send Checkout to eu }
scenario eu_db_down { fault { at 20s crash eu.db for 15s } }   // members are eu.api, eu.db, …
```

A component's members are named `<copy>.<member>` in results, faults and expressions (`util(eu.api)`);
callers outside reach only what it `expose`s. Comparing two providers is one changed `wire` line.

## Reading results

| Field | Meaning |
|---|---|
| `slos[].verdict` | `met` if the whole 95% interval satisfies the objective, `violated` if none of it does, `uncertain` otherwise |
| `requests.<type>` | Root types first (sent by workloads). Latency covers `ok` responses only, so read it next to `availability` |
| `phases` | The run split at fault starts and ends; requests belong to the phase they were created in |
| `findings` | `F1…`, most severe first: `slo`, `fault_impact` (with recovery time, or "no recovery": metastable), `amplification` (calls per root, e.g. retry storms), `bottleneck`, `wait_breakdown`, `validity`, `run_error` |
| `validity` | Little's law error, analytic estimate vs. simulation, precision flags |

Errors: every code is listed at `simrun://errors` (e.g. `E0201` no route between two services, `RT0201` too many live requests, meaning offered load exceeds capacity). Run-time errors are results with `status: "error"`, not failures of the tool.

Examples: `simrun://examples/mm1`, `three-tier`, `checkout`, `retry-storm`, `cache-lru` (LRU cache, library profiles), `order-pipeline` (store, workers, pool, locks), `autoscale` (control loop); experiments: `simrun://examples/experiments/checkout-design`, `experiments/load-sweep`.

{% endraw %}
