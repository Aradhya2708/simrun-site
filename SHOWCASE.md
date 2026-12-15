---
title: "What SimRUN can do today"
---
{% raw %}
# What SimRUN can do today

Five questions answered with the current build. Every number below comes from a real run on the
development machine (release build, 2026-11-23); the commands reproduce them exactly, because
the same model and seed always give the same result. Wall-clock times are for the whole
experiment, all replications included.

## 1. An agent sizes a database over MCP

A scripted client drove the installed wheel through `python -m simrun mcp`, making the same calls
an agent makes ([AGENTS.md](AGENTS.html) shows how to connect a real one). The whole session took
about 3 seconds.

1. **Read** `simrun://docs/quickstart` and `simrun://stdlib/profiles`.
2. **Draft** a checkout API in front of `postgres(pool: 20, vcpus: VCPUS)` at 600 requests/s, SLO
   p99 < 50 ms and 99.9% availability, plus a scenario where the database loses half its cores
   from 20 s to 40 s. `simrun_check` answers `E0201 no route from 'api' to 'db'` with the fix
   (`link api <-> db { … }`); the second check is clean and its estimate puts the database at
   72% utilization.
3. **Run** both with replications. Normal: p99 22.0 ms [21.7–22.3], availability 100%, both SLOs
   met. Half the cores: availability **57%**. `simrun_sql` on the phases explains it:

   | phase | fault | availability | p99 |
   |---|---|---|---|
   | before | | 100% | 22.0 ms |
   | during | `set db/cores` | **1.1%** | 100 ms |
   | after | | 79% | 34.8 ms |

   The API gives up after 100 ms, but the database keeps working on the abandoned queries
   (timeouts are on the caller's side), so almost nothing succeeds until the backlog clears.
4. **Compare** 4 against 8 vCPUs with `simrun_experiment` (5 seeds, same requests for both). The
   ADR it returns, abridged:

   | | normal p99 | half-cores p99 | half-cores availability | cost |
   |---|---|---|---|---|
   | 4 vCPUs | 22.0 ms | 46.3 ms (imprecise) | 57.2% | $0.25/h |
   | 8 vCPUs | 18.5 ms | 20.1 ms | **100%** | $0.50/h |

   Paired verdicts: 8 vCPUs is better on availability by +42.8 points [+42.1, +43.6] and worse
   on cost by +100%. The regime analysis shows the 4-vCPU design at **0 successful requests per
   second from 20.4 s to 43.8 s**, outlasting the 20 s fault.

Building this showcase also caught two modelling mistakes, which is the point of the loop: the
library's `postgres` charged the same for 4 and 8 vCPUs (now priced per vCPU), and the first
draft's fault set the database to 2 cores in *both* designs instead of halving each (now
`set db.cores = VCPUS / 2`). Both were visible in the scorecard.

## 2. Retries that never let go

`examples/retry_storm.sim`: a gateway retries up to 3 times with backoff; the backend briefly
loses half its cores (40–50 s).

```powershell
simrun experiment examples/experiments/retry_storm.sim
```

| design | availability [95% CI] | successful requests per second, over time |
|---|---|---|
| retries | 27.4% | 1,102/s until 37 s · 878/s · **0/s from 40.8 s to the end (120 s)** |
| no retries | 76.5% | 1,102/s · 878/s · 0/s until 66 s · **1,096/s from 66 s** |

Removing retries is better by +49.1 points [+48.6, +49.5]. With retries the system never
recovers, although the fault ended at 50 s: every failure adds three more requests, the backend
stays saturated, and everything times out. SimRUN flags it as metastable (1.9 s for the experiment).

## 3. How big should the cache be?

`examples/cache_lru.sim`: 3,000 views/s over 50,000 products with Zipf popularity, a Redis-like
LRU cache in front of `postgres(pool: 32, vcpus: 8)`. The hit ratio is simulated per request,
not assumed.

```powershell
simrun experiment examples/experiments/cache_sizing.sim
```

| cache entries | hit ratio | database utilization | p99 | mean |
|---|---|---|---|---|
| 500 | 31.8% | 100% (saturated) | 10.9 s | 6.7 s |
| 2,000 | 47.3% | 94% | 36.5 ms | 7.3 ms |
| 5,000 | 59.4% | 73% | 15.7 ms | 3.2 ms |
| 15,000 | 76.6% | 42% | 12.9 ms | 2.0 ms |
| 40,000 | 85.4% | 26% | 11.5 ms | 1.5 ms |

The knee is at 2,000 entries: below it the database saturates and latency explodes; above 15,000
each extra entry buys little latency, but still frees database capacity. (4.5 s for the
experiment. The cache node is priced flat, so cost doesn't change with size here; give it a
per-size price if memory cost matters.)

## 4. Which matters more: the autoscaling rule or the boot time?

`examples/autoscale.sim`: 300 requests/s, then a burst to 1,800/s from 100 s to 200 s. Every 10 s a
rule sets the replica count (2 to 8, one replica serves about 500/s). RULE 0 adds or removes one
replica on utilization thresholds; RULE 1 sizes for the measured arrival rate.

```powershell
simrun experiment examples/experiments/autoscaler_tuning.sim
```

| rule | boot 5 s | boot 15 s | boot 30 s |
|---|---|---|---|
| utilization thresholds | p99 48 s | 84 s | 127 s |
| arrival rate | **p99 0.19 s** | 9.2 s | 31 s |

Only the arrival-rate rule with fast boots meets the 200 ms SLO (on average, $0.35/h). Two
lessons a spreadsheet wouldn't give: utilization tops out at 100%, so a utilization rule can't
see the backlog that builds during the burst and adds one replica at a time; and with 30 s boots
no reactive rule is fast enough, so the remedy is headroom (more replicas in reserve), not a
smarter rule. (5 s for 30 runs of 300 simulated seconds each.)

## 5. Back-pressure: how many workers does a pipeline need?

`examples/order_pipeline.sim`: the API answers at once and queues work in two stores; batch
workers write orders through a connection pool, ledger workers update balances under per-account
locks. `on_full block` makes the API wait when the ledger queue is full.

```powershell
simrun experiment examples/experiments/pipeline_ledgers.sim
```

| ledger workers | p99 at 800/s | p99 at 2,000/s (peak) |
|---|---|---|
| 1 | 1.4 ms | **49.7 s** |
| 2 | 1.4 ms | 1.4 ms |
| 3–4 | 1.4 ms | 1.4 ms |

One ledger (about 1,000 updates/s) falls behind at peak; its queue fills, and the block policy
pushes the wait back onto every API request. Two are enough. The knee detector reports exactly
that (2.4 s for the experiment).

## What to keep in mind

- Results are as good as the model's numbers. The standard library's defaults are labelled
  "not measured" and show up in each run's assumptions ledger; an experiment's `sensitivity 20%`
  tells which ones change the answer.
- One run has no confidence intervals: use replications (the MCP tools default to `"auto"`).
  Where five seeds aren't enough, the reports say "imprecise".
- Reproduce any number with the command shown; run ids are content hashes, so a repeated
  request is served from the store.

{% endraw %}
