---
title: "The optimizer: offline design search"
---
{% raw %}
# The optimizer: offline design search

Status: **O1–O6 built** (2026-12-15; parts of O5 deferred, see its status). Milestones are in §11, and what each built is
listed under it.

The optimizer finds the cheapest design that meets every SLO, every `check` and the budget in every
scenario. It can also map the trade-off between cost and latency. It does this **without an LLM**:
it proposes designs, SimRUN scores them, and known offline methods decide what to try next.

The LLM and the optimizer do different jobs. An agent (or a person) proposes *architectures*. The
optimizer *sizes and tunes* each one and picks between them. The agent can call the optimizer as a
tool. The optimizer never needs the agent.

## 1. Goals and non-goals

| # | Goal |
|---|---|
| G1 | **Cheapest feasible design.** Minimise the monthly cost, blended by `time_share`, subject to SLOs, budgets and checks in every scenario. |
| G2 | **Trade-offs.** Cost against p99 or availability as a frontier. What loosening each limit would save. |
| G3 | **Few simulations.** Use the structure SimRUN already exposes (analytic estimator, determinism, common random numbers, bottleneck findings) instead of blind search. |
| G4 | **Honest answers.** Intervals, checks on seeds the search never saw, a margin from the SLO edge, and the assumptions the answer depends on. |
| G5 | **Reproducible.** The same spec, models and core give the same `optimization_id` and the same answer. |

Non-goals for now:
- **Inventing architectures.** Structural choices are a list of given variants (model files or
  sketches). Inventing new ones stays with the agent or the person.
- **Continuous-time control policies** (learned autoscalers, reinforcement learning).
  Tuning thresholds is in scope; learning policies is not.
- **Calibration** (fitting profiles to real latency logs). That is ROADMAP M6. The optimizer reports
  how much the answer depends on uncalibrated numbers but doesn't fix them.

## 2. Where it sits

```
 optimize spec ──► simrun.optimize ── portfolio of stages (§5) ──────────────────┐
                        │ candidate = (variant, overrides)                         │
                        ▼                                                          │
                  Evaluator (§4): levels L0–L3, cache keyed by model_id + seeds    │
                        │  Model.check_report() · ops.run(...)                     │
                        ▼                                                          ▼
                  Scorer: cost, violations, uncertainty     shortlist ──► ops.experiment ──► ops.design
```

- **Decoupled.** `simrun.optimize` uses only the public surface: `Model` (`check_report`,
  `model_id`, `knobs`, `estimate`), `ops.run` (`overrides`, `scales`, `replications`, `reuse`) and
  `ops.experiment`. It never reaches into the VM, the compiler or the store. If those APIs keep their
  JSON contracts, the optimizer keeps working. It could move to its own package without changes.
- **Standard library only** (D12, D20). TPE, local search, NSGA-II and the GA are small enough to
  write ourselves. No numpy, Optuna or DEAP.
- **Parallel across candidates**, using the same worker processes as experiments
  (`ExperimentRunner.parallel`). One run is never split (DESIGN non-goal).

## 3. The problem

### 3.1 Genes

A candidate is one variant plus one value per gene. Every gene becomes a compile-time **override**
(`ops.run(overrides=…)`), so each candidate has its own `model_id` and is cached like any run.

| Role | Type | Examples | How it reaches the model |
|---|---|---|---|
| `capacity` | int, log-int | `replicas`, `threads`, `cores`, pool size, `vcpus` of a catalog part, LRU size | a `param`/`const` used where the compiler needs a number |
| `policy` | int, float, duration, bool | timeouts, `retries`, backoff, breaker settings, autoscale thresholds, queue limits | a `param`/`const` |
| `choice` | categorical | `single_db` / `read_replicas` / `cache_aside`; `stripe` vs `adyen` wiring | one variant per value (a model file, or a sketch) |

- **`capacity` genes are declared monotone.** More capacity never makes an SLO worse, and never
  costs less. The search (§5.2) relies on this, so it is declared by the author, not guessed.
  If a run contradicts it, the optimizer **reports a monotonicity violation** (for example: more API
  threads overloaded the database) and moves the gene to `policy`.
- **`policy` genes have no assumed shape.** Retries and timeouts are where metastable failures
  live (`examples/retry_storm.sim`).
- **`choice` genes are variants**, because catalog presets, `wire` targets and whole architectures
  aren't consts or params today. A sketch makes this easier: a box's `preset` is a field in a
  document, so a sketch variant can be generated per value (§7).
- **Conditional genes**: a gene can name the variants it applies to (`CACHE_SIZE` only in
  `cache_aside`). The search space is a tree, not a box.
- **Bounds**: `min..max` with a step, `log` for spans over a factor of ~10, or a list of values.

### 3.2 Objectives

| Mode | Meaning |
|---|---|
| `cheapest` (default) | Minimise blended monthly cost subject to every constraint. |
| `frontier` | Cost against one other metric (`Checkout.p99`, `Checkout.availability`): the cheapest feasible design at each of several limits (§5.5). |
| `most` | Maximise a load or headroom factor within the budget ("how many users can 2,000/month serve?"). Uses the same search with the load as a `scales` factor. |

### 3.3 Constraints

- Every `slo` of the model in every listed scenario, with an optional **margin**: `margin 10%`
  tightens a `p99 < 200ms` target to 180 ms for the search only. The final report judges against
  the real target.
- `budget` per scenario (`budget 2000/month`, `budget during peak … 4000/month`), judged on the cost
  interval like experiments do.
- Every `check` block (`lost_writes(orders) == 0`).
- A candidate that doesn't compile, or fails at run time (RT…), is infeasible, and its diagnostic
  is kept.

### 3.4 The spec

Phase 1 reads a JSON spec (Python only, no compiler change). An `optimize` block for `.sim` files
comes later through `ExperimentReader` (§11, O5) and lowers to the same JSON.

```sim
optimize checkout_cost {
  variants {
    replicas = "read_replicas.sim"
    cache    = "cache_aside.sim"
  }
  search {
    api_replicas in 1..12           capacity
    db_vcpus     in [2, 4, 8, 16]   capacity
    CACHE_SIZE   in log 500..50000  capacity  only cache
    call_timeout in 50ms..1s        policy
    max_retries  in 0..3            policy
  }
  scenarios  { normal; peak; az_loss }
  time_share { peak 10% }
  minimize cost.per_month           // or: frontier cost.per_month vs Checkout.p99 at [150ms, 200ms, 300ms]
  subject to { slos; checks; budget 2000/month; budget during peak 4000/month }
  margin 10%
  robust { load x1.2 }              // optional: also meet the SLOs at 1.2× load (§8)
  method auto                       // auto | grid | portfolio | tpe | ga
  evaluations 300                   // full-run budget (L3 equivalents)
  seed 1
}
```

```json
{
  "variants": {"replicas": "read_replicas.sim", "cache": "cache_aside.sim"},
  "search": {
    "api_replicas": {"role": "capacity", "range": [1, 12]},
    "db_vcpus":     {"role": "capacity", "values": [2, 4, 8, 16]},
    "CACHE_SIZE":   {"role": "capacity", "range": [500, 50000], "log": true, "only": ["cache"]},
    "call_timeout": {"role": "policy", "range": ["50ms", "1s"]},
    "max_retries":  {"role": "policy", "range": [0, 3]}
  },
  "scenarios": ["normal", "peak", "az_loss"],
  "time_share": {"peak": 0.1},
  "objective": {"minimize": "cost.per_month"},
  "constraints": {"slos": true, "checks": true, "budget_per_month": 2000,
                  "scenario_budgets_per_month": {"peak": 4000}},
  "margin": 0.1,
  "method": "auto",
  "evaluations": 300,
  "seed": 1
}
```

Each gene name must be a `knob` of every variant it applies to (`check_report()["knobs"]`).
Otherwise it is a spec error, raised before anything runs.

## 4. Evaluation

### 4.1 Levels of evaluation

Most candidates are ruled out before they are simulated. Each level is cheaper than the next and
only rejects, never accepts:

| Level | What it runs | Cost | Rejects when |
|---|---|---|---|
| **L0** | compile + static cost (`check_report()`, `W0608`) | ~ms | doesn't compile; the estimated cost already breaks the budget. Not for autoscaled services, whose cost is only known from a run. |
| **L1** | analytic estimator (`estimate`: ρ per instance, mean latency) | ~ms | any resource at ρ ≥ 1 in any scenario with load (failure scenarios are skipped: the estimator says it isn't valid there); estimated mean latency already over the p99 target |
| **L2** | one short run per scenario, most-likely-to-fail scenario first | ~0.1–0.5 s | an SLO fails clearly (the verdict holds even widened by the noise L2 has shown on this model) |
| **L3** | `replications` on the frozen seed set (§4.3), every scenario, full horizon | ~1 s+ | the real verdict |

- **Fault scenarios always use the full horizon.** A short run can pass a retry storm that never
  recovers.
- Order of scenarios at L2/L3: the one that failed most often so far first, so an infeasible
  candidate costs one scenario, not three.
- Each level's rejections are counted in the result (`pruned_by: {L0: …, L1: …, L2: …}`), so the
  benchmarks (§10) can show what each level saves.

### 4.2 Scoring

Feasibility-first comparison (Deb's rules). No penalty weights to tune:

1. A feasible candidate beats an infeasible one.
2. Between feasible candidates, lower blended cost wins (the same blending as experiments'
   `recommend`).
3. Between infeasible candidates, lower **total violation** wins. Each constraint contributes how far
   it misses, relative to its limit: `max(0, (p99 − target) / target)`,
   `max(0, (target − availability) / (1 − target))`, `max(0, (cost − budget) / budget)`, and 1 per
   failed check. Summed over constraints and scenarios.

Verdicts carry uncertainty. A candidate whose only problems are `uncertain` verdicts is **undecided**:
it's neither discarded nor allowed to win until resolved (§4.3).

### 4.3 Noise: frozen seeds, racing, fresh seeds

SimRUN is deterministic given its inputs (R1, D8). The optimizer uses that:

- **Frozen seeds.** All candidates in the search run on the same seed set (replications 1…N of
  seed `s`). With common random numbers (D5) the noisy problem becomes a *deterministic* one:
  the same candidate always scores the same, two candidates are compared on the same requests, and
  deterministic search (§5.2) is sound.
- **Racing.** A candidate that is undecided *and* could still beat the best feasible one so far gets
  more replications (up to 20, like `seeds auto`). Others don't. Most of the simulation budget goes
  to the feasibility boundary anyway, because that is where the optimum is, so it should go only
  to candidates that matter.
- **Cache.** The cache key is `(model_id, scenario, seeds, horizon)`, exactly the `run_id`. A
  candidate revisited by any stage costs nothing. Cached runs count as zero evaluations.
- **Fresh seeds for the answer.** Freezing seeds lets the search overfit them (the winner's curse).
  The final selection (§5.4) runs the shortlist on a seed set the search never saw. A winner that
  fails there is reported as such.

## 5. The portfolio

Stages are ordered from the most structure-aware (cheapest) to the most general. Each one
**hands its best candidates to the next as seeds**, and all stages share one cache and one
evaluation budget.

```
S1 analytic seed ──► S2 corrected capacity search ──► S3 policy & choice tuning ──► S4 selection
    (ms, no runs)        (monotone, local)              (TPE; GA fallback)            (experiment, fresh seeds)
                               ▲                              │
                               └──── alternate while improving (block coordinate descent)
S5 frontier and what-ifs: repeat S2–S4 at several limits, warm-started
```

### 5.1 S1: analytic seed

Size the `capacity` genes on the estimator alone, per variant, in milliseconds.

- Start at the smallest capacity with ρ < ρ_max (default 0.85) on every resource, in every scenario
  with load.
- **Greedy marginal allocation**: while some SLO's estimate misses, add one step of the gene with
  the best *estimated latency gain per unit of cost*, on the resource the estimator shows as the
  biggest contributor. Erlang-C waiting time is convex in the number of servers, so this greedy is
  close to optimal for the separable case.
- The estimator gives **mean** latency, while SLOs are on p99. S1 uses a tail factor `k` with
  p99 ≈ k × mean. Its first value is the exponential tail (k ≈ 4.6). S2 then learns `k` per request
  type from simulations.
- Output: one seed candidate per variant, plus the estimate it is based on. If the estimate isn't
  valid for a model (it says so), S1 falls back to the variant's own values as the seed.

S1 never decides anything: it is a starting point. Its value is that S2 starts near the boundary,
not at the bottom or the top of the range.

### 5.2 S2: corrected capacity search

Find the cheapest feasible `capacity` setting near the seed, with `policy` genes held fixed.
Every candidate here is verified by simulation.

1. **Correct the analytic model.** Simulate the seed (L3). For each resource, compare simulated with
   estimated utilization and waiting, and for each request type the simulated p99 with the
   estimated mean. That gives correction factors (utilization ratio per resource, `k` per type).
   Rerun S1 with them and simulate the new seed. Repeat while the seed moves, at most 3 times.
   This method is known as *space mapping*. It usually lands within one or two steps of the
   boundary in a handful of runs.
2. **Search the boundary with dominance pruning.** Keep the set of known feasible (F) and infeasible
   (I) candidates. Because capacity genes are monotone:
   - a candidate with at most the capacity of some member of I, everywhere, is infeasible without
     running;
   - a candidate with at least the capacity of some member of F, everywhere, is feasible but costs
     more, so it is never tried.
3. **Moves**, cheapest saving first:
   - *down*: lower one gene by one step (keep it if still feasible);
   - *up*: if infeasible, raise the gene the **bottleneck finding** names (`analysis.py`'s detector
     already names the resource and its utilization);
   - *trade*: down one gene, up another (a bigger cache allows a smaller database). Trade moves stop
     the search at a 1-step local optimum that isn't the real one.
4. Stop when no down or trade move from the best feasible candidate is feasible. That is a local
   optimum over ±1-step moves. It is the same structure as COMPASS (Hong & Nelson), adapted to
   frozen seeds.

If the author declared a gene `capacity` but a run shows a raise made things worse, S2 reports a
**monotonicity violation** with both runs and hands the gene to S3.

### 5.3 S3: policy and choice tuning

Tune `policy` genes, with no shape assumed, and decide between `choice` variants.

- **TPE** (tree-structured Parzen estimator) is the default. It handles mixed, conditional search
  spaces naturally and needs only sorting and kernel density estimates, so it is easy to write with
  the standard library. Constraints follow the "probability of feasibility" idea: candidates are
  proposed where good designs are likely *and* feasibility is likely.
- **Using the evaluation levels (BOHB style)**: candidates first get L2. Only the better fraction
  (successive halving, η = 3) is promoted to L3.
- **Alternation**: after S3 changes `policy` genes, S2 reruns from the current best (capacity needs
  can change when timeouts or retries change). At most 3 rounds, stopping when a round improves the
  cost by less than 1% or the budget runs out.
- **Choice genes**: each variant gets S1 and S2 of its own. S3 then spends its budget across
  variants in proportion to how close each one's best is to the overall best (successive halving
  over variants). A variant that is clearly worse after its S2 gets nothing more.
- **GA fallback** (`method ga`, or chosen by `auto` when an L3 evaluation takes under ~0.2 s and
  there are ≥ 8 workers): mixed-gene GA with tournament selection, uniform crossover, a mutation per
  gene type (±step, ×/÷ for log genes, resampling for categoricals) and elitism, seeded with S2's
  result. With cheap evaluations and many workers, its parallelism outweighs its sample hunger.

### 5.4 S4: selection

Pick the answer with the tool SimRUN already trusts for decisions.

- The shortlist: the best feasible candidate, up to 4 runners-up within 10% of its cost, and any
  undecided candidate that could beat it.
- They become an **experiment spec**: one variant per candidate with its overrides, every scenario,
  the budgets and `time_share`, `seeds auto`, on a **fresh seed** (the search seed plus a fixed
  offset). `ops.experiment` gives paired verdicts, the recommendation and the ADR.
  `ops.design(experiment_id=…)` then gives the design document.
- If the experiment's recommendation differs from the search's best (the winner's curse caught it),
  the result says so, and the experiment's verdict wins.

### 5.5 S5: frontier and what-ifs

- **Frontier, two objectives:** the **ε-constraint method**. Solve `cheapest` at each limit
  (`p99 < 150, 200, 300 ms`), warm-starting each solve from the previous answer. With the shared
  cache, later points cost a fraction of the first. **NSGA-II** is used only for three or more
  objectives, where ε-constraint grids grow too fast.
- **What loosening each limit would save:** for the binding constraints of the answer (those within
  the margin, or whose relaxation changes the answer), re-solve with that limit loosened by a step
  (p99 +25%, availability one nine less, a scenario dropped, budget not applicable). The result
  lists *"p99 200 → 250 ms: saves 410/month (design X)"*. Warm-started and cached, this costs a
  few S2 passes, not a new search.
- **When nothing fits:** the cheapest feasible design at any cost (if the ranges allow one), the
  closest design within budget and what it misses, and the cheapest limit relaxation that makes
  something fit.

### 5.6 `method auto`

| Situation | Plan |
|---|---|
| ≤ 200 candidates left after L0/L1 pruning | **pruned grid**: evaluate them all at L2, then L3 for the best 20%, then S4 |
| Only `capacity` genes | S1 → S2 → S4 |
| `policy` or `choice` genes too | S1 → S2 ⇄ S3 → S4 |
| Cheap evaluations (< ~0.2 s at L3) and ≥ 8 workers | S1 → S2 → GA → S4 |
| `frontier` | the plan above at each limit (S5) |

The result names the plan it chose and why, so a person can override it with `method`.

## 6. Outputs

An optimization is stored like an experiment: `<workspace>/optimizations/o_<id>/`, where
`id = H(spec, model_ids of the variants, core version, results version, optimizer version)`. A
repeated call with the same inputs returns the stored result (`cached`).

| File | Contents |
|---|---|
| `result.json` | `optimization_id`, `status` (`found`, `none_feasible`, `budget_exhausted`), `plan`, `best` (variant, gene values, overrides, `model_id`, cost blended and per scenario, verdicts per scenario and SLO, run ids), `shortlist`, `experiment_id`, `binding` (constraints that set the price), `relaxations` (what loosening would save), `frontier` (S5), `gene_effects` (how much each gene moved cost and feasibility across the evaluations), `monotonicity_violations`, `evaluations` (counts per level and pruning reason, cache hits, wall-clock), `warnings` |
| `evaluations.jsonl` | every candidate: genes, level reached, verdicts, cost, `run_id`s, which stage proposed it |
| `report.md` / `report.html` | the answer first, then binding constraints, relaxations, frontier chart, convergence chart, gene effects, assumptions the answer depends on |
| `shortlist.experiment.json` | the S4 spec, rerunnable with `simrun experiment` |
| `views/*.svg` | `convergence` (best feasible cost against evaluations, with levels), `frontier`, `gene_effects` |

Results cite runs by `run_id` and findings by id, like everything else in SimRUN (R8).

## 7. Surfaces

- `ops.optimize(file=None, *, spec=None, workspace=None, budget_seconds=None, parallel=None,
  progress=None) -> Json`. Same shape as `ops.experiment` (D14).
- CLI: `simrun optimize FILE|--spec JSON [--json] [--parallel N] [--budget-seconds S]`.
- MCP: `simrun_optimize` (spec in, brief result out; `simrun://optimizations/<id>` resources for
  the full result and report). The `design_within_budget` prompt gains a step: after a first
  feasible design, *"use `simrun_optimize` to size it, then `simrun_experiment` on its shortlist"*.
- `simrun serve`: an optimization runs as a background job with server-sent events (`jobs.py`),
  streaming the best feasible cost as it improves (`GET /api/sketches/<id>/optimize`,
  `POST /api/optimize`; docs/SANDBOX.md).
- Sandbox: an **Optimize** panel on a sketch. Pick settings on boxes as genes (size, replicas, cache
  size, timeouts) and presets as choices. The result appears as a new variant, compared with the
  current one in the existing variant comparison. Sketch genes are edits to the sketch document,
  compiled per candidate, so presets and wiring become ordinary genes there (`optimize/sketch.py`).

## 8. Honesty and robustness

An optimizer exploits whatever the model gets wrong. These rules are there to keep it from
producing confident nonsense:

- **Margin** (default 10%) keeps the answer off the SLO edge. The final verdicts use the real target.
- **Robustness** (`robust { load x1.2 }`): the answer must also meet the SLOs with the load scaled
  (through `scales`). An answer that only meets them at the nominal load is flagged.
- **Fresh seeds** for the final verdict (§5.4).
- **Assumptions the answer depends on.** The winner gets a sensitivity pass (the experiment's
  `sensitivity`). The report lists the numbers that move its cost or verdicts most, and marks those
  whose `@source` says they are library defaults, not measurements: *"the answer depends on
  `postgres.query` = 4 ms, an uncalibrated default"*.
- **Model artefacts the optimizer likes to exploit** are warned about when the winner relies on
  them: replicas without `detect` (instant failover), caches that start empty in short horizons,
  failure scenarios shorter than their recovery.
- **No false precision.** Costs are given with their interval and rounded to what the interval
  supports.

## 9. Code layout

```
python/simrun/optimize/
  __init__.py      # ops-facing entry: Optimizer.run(spec) -> result
  spec.py          # OptimizeSpec (JSON, later from ExperimentReader), validation against knobs
  space.py         # genes, roles, conditional tree, neighbours, dominance order
  evaluate.py      # Evaluator: levels L0–L3, frozen seeds, racing, cache, parallel workers
  score.py         # violations, Deb comparison, blended cost (shared with experiment.recommend)
  analytic.py      # S1: greedy marginal allocation on the estimate, correction factors
  local.py         # S2: corrected boundary search with dominance pruning and trade moves
  tpe.py           # S3: constrained TPE with successive halving
  ga.py            # S3 fallback: mixed-gene GA; NSGA-II for 3+ objectives
  frontier.py      # S5: ε-constraint sweeps, relaxations
  select.py        # S4: shortlist → experiment spec → ops.experiment
  report.py        # result.json, report.md/html, views
```

- Each stage is a class behind one interface (`Stage.run(state) -> state`), so `auto`, benchmarks
  and tests can combine them freely.
- Stages get randomness only from a keyed generator seeded from the spec's `seed`. No global
  `random`, no wall-clock-dependent decisions (G5). With parallel workers, results are recorded in
  candidate order, not completion order.
- Tests in `python/tests/test_optimize_*.py`: unit tests per stage on synthetic score functions
  (no simulation), and end-to-end tests on small models from `examples/`.

## 10. Benchmarks and validation

`evals/optimize/` holds problems whose optimum is known **independently of the optimizer**, like
`evals/truth.py` does for the simulator:

| Problem | Genes | Truth from |
|---|---|---|
| Tandem M/M/c sizing (3 stations, p99 and budget) | 3 capacity | exhaustive search over Erlang-C (analytic) |
| Cache sizing under Zipf (`examples/cache_lru.sim`) | 1 capacity, log | Che's approximation + exhaustive simulation |
| Checkout within 1,500/month (`examples/experiments/checkout_budget.sim`) | 3 choices + 3 capacity | exhaustive simulation, computed once and stored |
| Retry storm (`examples/retry_storm.sim`) | 2 policy (timeout, retries) + 1 capacity | exhaustive simulation; non-monotone on purpose |
| Synthetic 10-gene service graph | 7 capacity + 3 policy | exhaustive simulation over a coarse grid, computed once (expensive, offline) |

Methods raced on each: random search, pruned grid, the portfolio, TPE alone, GA alone.

Measured: **simulations to reach the optimum** (L3 equivalents), wall-clock time, **regret** (cost
above the true optimum), and the **false-feasible rate** (answers that fail on fresh seeds). Also
measured on real designs: how many candidates are left after L0/L1 pruning. If it is usually under
a few hundred, the pruned grid is enough there and S3 is rarely needed.

## 11. Milestones

| | Deliverable | Exit criterion |
|---|---|---|
| **O0** | This document reviewed; JSON spec schema (`schemas/optimize.schema.json`); `Evaluator` interface | Decision D21 accepted |
| **O1** | `spec`, `space`, `evaluate` (L3 only, frozen seeds, cache), `score`; random search and grid; S4 selection; `ops.optimize`, CLI | Reproduces the `checkout_budget` recommendation; the same spec gives the same `optimization_id` and answer twice |
| **O2** | L0 and L1 pruning, L2 short runs, scenario ordering, racing | On the benchmarks, the same answers as O1 with the share of runs each level saved reported; no answer changes from pruning |
| **O3** | S1 analytic seed and S2 corrected boundary search | Capacity-only benchmarks reach the optimum in ≤ 40 full simulations, ≥ 5× fewer than random search; regret 0 on the tandem M/M/c problem |
| **O4** | S3 (TPE, successive halving, alternation), GA fallback, `method auto` | Retry storm and the 10-gene problem: within 2% of the optimum, with fewer simulations than GA alone and random search; false-feasible rate 0 on fresh seeds |
| **O5** | S5 frontier and relaxations; robustness and assumption reporting; `optimize` block via `ExperimentReader`; MCP `simrun_optimize`; reports and views | A frontier and a relaxation table for checkout; an agent session uses the tool from `design_within_budget` |
| **O6** | `simrun serve` job and sandbox Optimize panel (sketch genes, presets as choices) | Optimize a template sketch from the canvas; the result shows as a variant |

O1 is worth building first whatever is decided later: every method needs the evaluator, the cache
and the scoring, and the benchmarks need O1 to race against.

**O1 status (2026-12-15): built.** `python/simrun/optimize/` (`spec`, `space`, `score`, `evaluate`,
`optimizer`), `ops.optimize`, `simrun optimize SPEC.json [--json]`, examples in
`examples/optimize/`, tests in `python/tests/test_optimize.py`.
- Both exit criteria are met. `checkout_budget.json` (three variants, no genes) picks
  `read_replicas` like the experiment. A repeated spec returns the stored result with the same
  `optimization_id`.
- `sized_checkout.json` (36 sizes of the read-replicas design, 10% margin, 1,500/month) finds a
  design at about 949/month, against 1,299 for the hand-sized one. That takes about 7 s on a laptop.
- What O1 does: JSON spec only; genes with `values` or `range` (`step`, `points`, `log`, units),
  `only` per variant, roles recorded but not used yet; level L3 only (every candidate in every
  scenario, `seeds` replications on the frozen search seed `0x5EED0000 + seed`); scoring with
  margin, budgets per scenario and checks; `method` `grid`, `random` or `auto` (grid when it
  fits `evaluations`); a shortlist sent to `ops.experiment` on the models' own seeds; stored
  `result.json`, `evaluations.jsonl`, `report.md`, `shortlist.experiment.json`.
- Not in O1: L0–L2 and racing (built in O2, below), S1–S3 (O3, O4), frontiers, an HTML report,
  the MCP tool (O5).

**O2 status (2026-12-15): built.** `optimize/screen.py`, plus screening batches and racing in
`optimize/evaluate.py`.
- **L0** rejects a candidate whose estimated cost in a scenario is ≥ 2% over the *spec's* budget.
  A model's own `budget` isn't in the IR, so it is only judged by runs.
- **L1** rejects a candidate when the estimator finds the path of a request type with an SLO
  saturated (an unbounded mean latency), or when the estimated mean is over 1.25× a p90, p99, p999
  or mean target. It is skipped where the estimate is `approximate`.
- **L2** makes one run per scenario on the full horizon. Scenarios go in the order that has
  rejected most candidates in earlier batches (16 candidates per batch, a fixed size, so results
  don't depend on `--parallel`). It rejects only on a clear failure (`screening.clear`, default
  0.5: latency or throughput off by half the target, availability failing 2× the allowed share
  beyond it), a failed check, or a cost over the spec's budget. The set of rejected candidates
  doesn't depend on the order; only which scenario is named does.
- **Racing**: after the search, undecided candidates cheaper than the best feasible one (all of
  them when none is feasible) get doubled replications, up to 20, for two rounds.
- `"screening": false` or `{"static", "analytic", "short", "clear", "race"}` switch levels off.
  Results carry `levels` (`pruned_by` per level, single runs, full runs, raced, scenario order),
  and each evaluation its `level` and `pruned` reason.
- **Exit criterion met** on `sized_checkout.json`: the same answer as with screening off, and every
  rejected candidate is infeasible when simulated in full (28 of 36: 13 at L0, 15 at L1). Full
  scenario runs drop from 108 to 24 (plus 24 single runs). In a fresh workspace, wall-clock time
  drops only from 9.5 s to 7.8 s: at this size, compiling, the selection experiment and its
  reports dominate. `test_one_run_rejects_what_the_estimate_cannot_see` covers L2 (a crash the
  estimator can't see).
- Not yet: shorter horizons at L2 (runs use the model's horizon) and racing during the search
  rather than after it. A benchmark with more than one model (§10) would show what each level
  saves in general, not just on one example.

**O3 status (2026-12-15): built.** `optimize/analytic.py` (S1), `optimize/local.py` (S2), and
`method portfolio` (also what `auto` picks when the grid exceeds `evaluations` and every gene is a
capacity gene). The benchmark is in `evals/optimize/`: `tandem.sim`, `optimum.py` (the Erlang-C
truth) and `bench.py`.
- **S1** starts every capacity gene at its smallest value and takes greedy marginal steps on the
  estimate: saturation first, then predicted latency excess (`k × estimated mean`, with
  exponential `k` until runs correct it), per unit of estimated cost.
- **S2** first sets `k` per (scenario, request type, metric) from the seed's runs and reseeds, at
  most 3 times. It then walks: up from an infeasible point, down or trade from a feasible one,
  comparing moves on the estimated cost. Dominance prunes points known to be infeasible or
  costlier. A contradicting run is recorded under `plan.monotonicity_violations`, and dominance
  is switched off for that variant. Undecided points get more replications before the walk uses
  them (`Evaluator.resolve`). Policy genes are held at the model's values, with a warning, until O4.
- **Exit criterion met.** Tandem M/M/c, 512 candidates, mean < 15.1 ms: the exact Erlang-C optimum
  (3, 4, 2) at 657/month, with regret 0 and **4 candidates simulated in full**. Random search
  needs 256 draws on average. SimRUN's means agree with Erlang C within 0.5% near the boundary.
- With a p99 target, the first seed (5, 6, 4) is oversized because the exponential `k` = 4.6 is
  wrong; the learned `k` is 2.65. One corrected reseed reaches the grid's optimum (2, 3, 2) with
  **2 full candidates against 294 for the screened grid** (57 s against 2 s).
- `sized_checkout.json`: the grid's cost (949/month, a price tie between two designs) with **1 full
  candidate against 36**.
- Limits: the walk finds a local optimum over ±1 steps and trades; a seed far from a disconnected
  feasible region can miss it. Availability and throughput SLOs aren't predicted by S1, so runs
  drive the walk for them. With several variants, each gets its own S1 and S2, with no budget split
  between variants yet (O4).

**O4 status (2026-12-15): built; exit criterion met on the 10-gene benchmark.** `optimize/tpe.py` (S3), `optimize/ga.py`
(the fallback), `optimize/portfolio.py` (the orchestration), methods `tpe` and `ga`. `auto` now
picks the grid if it fits, else the portfolio if any gene is a capacity gene, else TPE. The
benchmark is `evals/optimize/retry.sim` and `retry.json`, with `bench.py --retry`.
- **Portfolio:** S1 + S2 for every variant with policy at the model's values. Then contenders only
  (feasible within 25% of the best, or all while nothing is feasible). For each, TPE tunes policy
  at the *tightest* capacity: the cheapest single step down that fails. Policy only pays where it
  decides feasibility, and at the best point every policy may pass at the same cost (the first
  version tuned there and gained nothing). S2 then walks from the tuned point, for at most 3
  rounds with ≥ 1% gain each.
- **TPE:** ordered discrete genes, the best 25% against the rest by `rank_key`, histograms with
  half weight on neighbours, startup of 2 per gene, batches of 4, stopping after 3 rounds without
  improvement. Unlike the plan, there is no successive halving on L2 ranks: L2 is a
  clear-failure screen.
- **GA:** two elites, binary tournament, uniform crossover, ±1 mutations at 1/n, variant
  mutation at 0.1, and no genome scored twice.
- **Retry benchmark** (144 candidates; grid optimum 1,378/month: 14 cores with a ≥ 200 ms timeout,
  8 tied designs, found with 92 full). The portfolio finds it with **13 full candidates**. With the
  model's policy (3 retries, 100 ms), S2 alone stops at 16 cores (1,451). S3 at 14 cores finds the
  200 ms timeout. It is confirmed on fresh seeds (status `found`).
- **Against the alternatives** (full candidates when within 2% of the optimum; ✗ = missed). Random:
  8 or ✗ at budget 13, 22 or ✗ at 30, 44 and 32 at 60. GA: ✗ or 16 at 13, 34 and 30 at 30. TPE
  alone: ✗ ✗ at 13, 25 and 22 at 30. **The portfolio beats the GA and TPE alone, but not clearly
  random search here**: with 8 tied optima out of 144, random needs about 16 draws on average.
  This benchmark is too easy to separate them.
- **10-gene benchmark** (`evals/optimize/chain.sim`, `chain.json`; `bench.py --chain10`): ten
  M/M/c stations in a chain, cores 1–8 each, 8^10 ≈ 1.07e9 sizings, mean < 62 ms. No exhaustive
  run is needed: cost and mean are sums over stations, so merging per-station Pareto fronts gives
  the exact optimum (`optimum.chain_optimum`, 214-point front, 10 ms). It is (2,3,2,4,3,4,2,5,2,3)
  at 1,686/month. SimRUN agrees with Erlang C within 0.8% at the optimum and both its front
  neighbours, and the next cheaper sizing misses by 1.4%, so racing is exercised.
- **It found two bugs.** (1) An instance at exactly 100% utilization counted zero saturation, and
  its null mean was skipped as "saturated", so S1 seeded an unstable sizing (`_overload` now adds
  a floor). (2) Greedy marginal allocation overshot by 3%, and the walk's single trades couldn't
  undo it. `Analytic.polish` now repeats "one step up (or none), then steps down by cost saved per
  unit of SLO headroom" on the estimate alone. S1 hits the exact optimum at targets 54, 58, 62
  and 66 ms with zero runs (2–4 s of estimates).
- **Result** (regret against the exact optimum; full = candidates simulated in full; every answer
  was also checked against the analytic mean, with no false feasible):

  | method | budget | seed 1 | seed 2 |
  |---|---|---|---|
  | portfolio | 60 | **0.0%, 25 full** | **0.0%, 25 full** |
  | random | 60 / 150 | 32.5% / 32.5% | 55.0% / 55.0% |
  | TPE alone | 60 / 150 | 48.5% / 48.5% | none feasible / none feasible |
  | GA | 60 / 150 | 51.5% / 39.8% (153 full) | 16.9% / 16.9% (152 full) |

  The exit criterion is met: within 2% (exact), with far fewer simulations than the GA, which used
  its whole budget and still ended 17–52% off; random search and TPE alone never got within 15%.
  Caveat: random and TPE stopped early (most draws pruned at L0/L1, or TPE's patience ran out), so
  their "150" isn't 150 full runs. A bigger budget wouldn't have closed a 30–55% gap at 1e9
  candidates. "TPE alone: none feasible" is reported honestly as `none_feasible`, not as a false
  answer.
- **Scope of the evidence.** chain10 tests capacity genes, where the estimator is exact; that is
  the portfolio's best case. Policy genes are tested only on the 144-candidate retry benchmark,
  where the portfolio is not clearly better than random. Successive halving on L2 is not built.

**O5 status (2026-12-15): core built; some parts deferred.** `optimize/frontier.py` (S5),
`limits` and `objective.frontier` in the spec, relaxations and `binding` in every result, MCP
`simrun_optimize` with `simrun://optimizations/<id>/{result,report,evaluations,shortlist}`, and a step
in the `design_within_budget` prompt. This document is now served as `simrun://docs/optimize`.
- **Limits are judged, not simulated.** `limits: {"Checkout.p99": "150ms"}` replaces a model's
  target in every place a target is read: the L3 verdict, the L2 clear-failure test, the L1
  estimate and S1's estimator. The models are unchanged, so every run is reused. That is what makes
  frontiers and relaxations cheap: on the tandem a 5-point frontier takes 14 s from cold and 5 s
  from stored runs.
- **Confirmation without an experiment.** The selection experiment judges each model's own targets,
  so a solve with changed limits (frontier points, relaxations, user `limits`) is confirmed
  differently: the shortlist runs on the models' own seeds with 2× replications, raced up to 20
  like `seeds auto`, judged against the spec's limits with no margin. These solves have no
  `experiment_id`.
- **Frontier** (ε-constraint): each limit is a nested optimization, stored and inspectable. On the
  tandem (`Job.mean` at 13.8 / 14.5 / 15.1 / 16 / 18 ms) every point's search best is the exact
  Erlang-C optimum. Four confirm on fresh seeds. The 13.8 ms point has 0.3% headroom and stays
  `unconfirmed`, and the frontier says so rather than claiming it.
- **Relaxations:** for each SLO of the best fully simulated candidate, one step looser (latency +25%,
  availability one nine less, throughput −20%); each scenario but the first dropped; and when nothing
  fits, every budget ignored. Each gives the design it allows and `saves_per_month`, or `makes_it_fit`.
  The retry benchmark is the useful case: availability 99% → 90% saves 73/month, dropping the dip
  scenario saves 219, and p99 300 → 375 ms saves nothing. So `binding` is availability and the dip,
  not latency. On the checkout (`sized_checkout.json`) **no single relaxation saves anything**: peak
  and zone loss each force the same 949/month design on their own. The report says so rather than
  showing an empty "binding". A combined relaxation (two at once) is not built.
- **Frontier for checkout:** p99 at 60/80/100/150 ms is flat at 949/month. p99 sits near 29 ms, far
  below every limit; saturation of the primary database at peak sets the price. That's correct, but
  it makes a dull chart. A frontier on a metric that binds (availability there) would show a curve.
- **Deferred:** the `optimize` block in `.sim` files (`ExperimentReader` is C++: a compiler change,
  and JSON covers the need); `robust {load}` and the assumption/sensitivity pass of §8; HTML reports
  and `views/*.svg`; `simrun serve` jobs and the sandbox panel (built in O6). The exit criterion's "an agent session
  uses the tool from `design_within_budget`" is covered by the prompt step and an MCP test that calls
  the tool and reads its report.
- **Live agent session (2026-12-15).** A fresh agent with no knowledge of this work got the
  `design_within_budget` prompt and a checkout brief: 800/s, peak 2,400/s, zone loss, p99 < 100 ms,
  99.9%, budget 1,500/month. A headless Claude Code run couldn't sign in, so the agent was a
  subagent talking to the repo's MCP server through a small JSON-RPC shim. It saw the same tool
  descriptions, docs and prompt. It wrote three variant models (replicas only, cache + replicas,
  cache + readable standby), followed the prompt into `simrun_optimize`, and got `found`: cache +
  standby (API 5, DB 8 vCPU, cache 2) at 1,384/month, confirmed by experiment
  `x_17064d0d3cef1d727b75b97d`. The binding relaxation was dropping peak + zone loss (saves 140).
  It trusted the sizing after its own extra runs (zone b lost, a 65 s outage), but not the variant
  choice: the report never said what happened to the other variants.
- **What the session fixed.** (1) A per-variant section (`variants` in the result and the MCP brief)
  gives each variant's best candidate, status and why it lost; replicas only is ≥ 4,000/month at
  its cheapest estimate-feasible sizing. (2) **Dominance bug from O3:** a candidate rejected only on
  budget was recorded as infeasible, so every *cheaper* sizing below it was pruned as known
  infeasible, and a cheaper feasible one could raise a false monotonicity violation. Budget-only
  misses no longer feed dominance. (3) From a budget-only miss the walk no longer climbs (more
  capacity only costs more). It tries one step cheaper, then stops with "no design of this variant
  fits the budget". On the agent's spec: the same answer, 27 candidates looked at instead of 66.
  (4) The report reads "N simulated in full (M scenario runs)" instead of a bare run count that
  looked inconsistent.
- **Friction outside the optimizer** (reported by the agent, not fixed here): `simrun_design` says
  "Fails 1 of 3" (storage and egress from intake defaults) and "Meets every requirement" in the same
  document; experiments and the optimizer judge compute cost while the design document judges
  all-in cost; intake reads `read_share` as a share of API requests, not of database queries, and
  returns `ready` with derived storage and egress 7.8× the budget; LANGUAGE §2's
  `work lognormal(...) @source(...)` example doesn't compile (E0002); params can't feed
  distributions (E0406), so service times can't be policy genes; there is no documented way to
  model a primary with a standby that takes writes only on failover.
  This document stays out of the MCP server's docs until `simrun_optimize` exists.

**O6 status (2026-12-15): built.** Exit criterion met in the browser: the URL shortener template,
optimized from the canvas, became a variant and was compared with the drawing.
- **Sketch genes** (`optimize/sketch.py`). A sketch's settings aren't consts or params, and some can't
  be (`replicas 3` compiles to `replicas 3 spread [zone-a, zone-b, zone-c]`). So the spec gets an
  optional `ModelSource`: a candidate's model is the sketch with its genes written in, compiled to its
  own `.sim` and stored by hash. `spec.model_for(candidate)` is the single lookup that S1, screening,
  full runs and the shortlist go through; a `.sim` spec is unchanged. Genes are `<box>.<setting>` and
  `<from>-><to>.timeout_ms` or `.retries`. Sizes and counts are capacity genes; timeouts and retries
  are policy genes. Presets are variants, one per combination (at most 8). A preset choice drops the
  box's own settings that the part defines, so the part's numbers apply. `suggestions(sketch)` lists
  what a sketch offers, with current values and suggested ranges.
- **Job.** `JobRunner.submit_task` runs one long task that sends its own events. The optimizer got
  two hooks that don't change results: `observe` (per batch: looked at, simulated in full, the
  cheapest feasible so far) and `stop` (an event checked between batches; `OptimizationStopped`,
  nothing stored). Progress lines are translated into the canvas's words ("one short run ruled a
  design out"). The job answers with the design's values, its cost, the changed sketch (every
  scenario kept, including those not required) and, when nothing fits, the relaxations.
- **Relaxations only when nothing fits.** On the canvas the answer came in about 40 s, then
  re-solving once per limit took minutes more for a table nobody needed yet. The job now re-solves
  only when the outcome isn't `found`. That second run repeats the search from the workspace, so
  its runs are already stored.
- **Panel.** Settings grouped by box (sizes ticked by default; threads, pools and arrow policies
  offered), ready-made parts per box, which scenarios must pass, effort (30/60/150 evaluations), and
  the size of the space. While it runs: the best cost so far, counts, the current phase, Stop. The
  result shows a "now → optimized" table, the relaxations, and **Use as a variant**. That saves your
  edits, names the version it started from "As drawn" if it has no name, saves the answer as a new
  version, adopts it as one undo step, names it "Optimized · <cost>/month", and opens Variants with
  both ticked.
- **What the templates showed.** As drawn, the URL shortener (774/month, budget 1,500) fails peak,
  zone loss and cache down. With zone loss required nothing fits at any cost: writes fail while
  zone A's database primary is down, whatever the sizing, so "at any cost" finds nothing either.
  Without it, the optimizer finds a design at 1,117/month (API 3 → 4 instances at 3 vCPUs, database
  4 → 6 vCPUs, one load balancer). The comparison then shows it meeting peak (p99 13 ms against
  943) and cache down, and missing only zone loss, the scenario left out. The checkout template
  can't fit its budget: per-request prices (email API, payments) put it at 7,400/month in peak at
  the minimum sizing, and the optimizer says so after two short runs.
- **Speed.** A sketch run at peak takes about 3 s, and three replications about 23 s. A first
  search of the URL shortener (6 genes, 24,000 designs, 27 looked at, 2 simulated in full) takes
  about 80 s cold. Repeats come from the workspace.

## 12. Open questions

1. **Declaring monotonicity**: explicit `capacity` roles only, or also inferred from the echo (a
   param used only as `replicas`, `threads`, `cores` or a pool size)?
2. **Categorical presets in `.sim`**: a way to override a profile choice (`service db = $DB_PART()`)
   would make presets genes without variant files. Is it worth a language change?
3. **Autoscaled services at L0**: estimate their cost from the estimator's utilization and the
   scaling rule, or always simulate?
4. **Default evaluation budget**: a count of full simulations, a wall-clock limit, or both?
5. **Where the answer goes**: should a found design be written back as a model file (overrides
   applied), or only as overrides plus the experiment?

## 13. Proposed decision

| | Decision | Why |
|---|---|---|
| D21 (proposed) | **Design search is an offline portfolio over the operations API**: analytic seed → simulation-corrected monotone search → TPE for policies and choices → paired experiment on fresh seeds. The GA is a fallback, not the core. Standard library only. | Uses the structure SimRUN exposes (estimator, determinism, common random numbers, bottleneck findings), so it needs far fewer simulations than blind search. Keeping it on the public API keeps it decoupled from the core. Ending in an experiment keeps decisions on SimRUN's existing statistical footing |

{% endraw %}
