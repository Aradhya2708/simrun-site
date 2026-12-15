---
title: "SimRUN Semantics (normative)"
---
{% raw %}
# SimRUN Semantics (normative)

Status: draft v0.1 (2026-11-22). This document defines *what a model means*. The VM, the estimator and the conformance suite must agree with it. When the code and this document disagree, one of them has a bug that gets fixed. Rules are numbered (`S4.2`) so tests and issues can cite them.

Words: **MUST** = required; **default** = behaviour unless the model says otherwise.

---

## 1. Time and ordering

- **S1.1** Time is a `u64` count of ticks. One tick = `resolution` (default 1 ns). All delays are rounded to ticks with round-half-even and clamped to ≥ 0.
- **S1.2** The future event set is ordered by `(time, seq)`. `seq` is a global counter incremented each time an event is scheduled. Events with equal time are processed in the order they were scheduled.
- **S1.3** An event can't be scheduled before `now`. A zero delay schedules at `now` with a fresh `seq`, so it runs after every event already scheduled for `now`.
- **S1.4** Processing one event is **atomic**: no other event is processed until the activation it triggers yields or ends.

## 2. Requests and lineage

- **S2.1** A *request* has: `id`, `type`, `gen`, `parent` (none for root requests), `root_id`, `lineage` (the call-site path from the root), `attempt`, `created_at`, `origin` (the instance or source that created it).
- **S2.2** `root_id`s are assigned per source in arrival order: the k-th arrival of source `S` has root id `(S, k)`. The same source with the same seed produces the same root ids in every variant.
- **S2.3** A request ends exactly once, with one outcome: `ok`, `error(code)`, `timeout`, `dropped(reason)`, `crashed`, `cancelled`. A second ending is an internal error (`RT0901`).
- **S2.4** Latency of a request = time its response is *received at its origin* − `created_at`. For root requests the origin is the source; the source sits in its declared zone (or a zone-less "client" with zero distance to its target unless a link is declared).

## 3. Processes and activations

- **S3.1** A *process* is a piece of handler code plus a continuation `(pc, frame)`. Request handlers, `process` bodies and `every` bodies are processes.
- **S3.2** An *activation* runs from the continuation until a blocking operation (yield) or an end (`respond`, `drop`, end of a `process`/`every` body).
- **S3.3** An activation has a gas budget (default 100 000). Running out ends the run with `RT0101`. Gas resets at every activation.
- **S3.4** Non-blocking statements take zero simulated time.
- **S3.5** A blocking operation saves the continuation and registers exactly one way to resume (a scheduled event or a wait-queue entry), plus an optional timeout timer. Whichever happens first wins. The other is invalidated by incrementing the process's `gen` (§12).

## 4. Resources

- **S4.1** A resource has `capacity c ≥ 0`, `busy b`, a wait queue `Q` and a discipline (`fifo` default, `lifo`, `priority(expr)` with fifo among equal priorities). Invariant: `0 ≤ b`; `b ≤ c` except after a capacity decrease (S4.4).
- **S4.2** `acquire`: if `b < c` **and Q is empty**, grant now (`b += 1`) and continue in the same activation. Otherwise join `Q` and yield.
- **S4.3** `release`: `b -= 1`; then while `b < c` and `Q` is non-empty, take the next waiter by discipline, set `b += 1`, and schedule its `Granted` resume at `now`.
- **S4.4** Lowering capacity never preempts holders. Requests above the new capacity drain naturally; no new grants happen until `b < c`. Raising capacity runs the grant loop of S4.3 immediately.
- **S4.5** A wait queue with `limit L`: a request arriving at a full queue is not enqueued and ends with `dropped(queue_full)` (for service queues), or the `acquire` fails with `full` (for explicit resources).
- **S4.6** `acquire … timeout d`: if not granted within `d`, the waiter is removed from `Q` and the acquire fails with `timeout`.
- **S4.7** Explicit resources are only acquired in **block form** (`acquire r { … }`). Release happens on every exit path, including errors and crashes of the holder. The compiler guarantees this structurally, so leaks can't happen.
- **S4.8** Keyed resources (`resource lock[key] capacity 1`) behave as an independent resource per key. They are created on first use and removed when idle with an empty queue.

## 5. Services (desugaring)

A `service` instance with `threads T`, `cores C`, `queue D limit L` means:

```
resource threads(T)   with queue discipline D, limit L     // omitted ⇒ unlimited, no queue
resource cores(C)     fifo, unlimited                       // omitted ⇒ unlimited
on arrival of request r of type X:
    acquire threads                    // may queue or drop (S4.5)
    run handler X                      // `work d` = acquire cores; wait d; release cores
    release threads when handler ends  // respond / drop / crash / error
```

- **S5.1** `work d` holds one core for `d`. `sleep d` waits for `d` without a core. Both keep the thread.
- **S5.2** A `call` keeps the thread while waiting (thread-per-request). To model async servers, declare only `cores`.
- **S5.3** Arriving requests of a type the service has no handler for are a compile error (E0202), never a runtime case.

## 6. Calls, responses, timeouts and retries

- **S6.1** `call t.X(args)` creates a child request (lineage = parent lineage + call-site id), picks the target instance (group policy, S6.6), sends it over the channel, and yields.
- **S6.2** The callee's `respond` sends the response back over the reverse channel. The caller resumes with `Response(result)` when it arrives.
- **S6.3** `timeout d`: a Timer is armed with the call. If it fires first, the caller resumes with `result.timed_out`. A late response is discarded on arrival (generation mismatch).
- **S6.4** **Timeouts are caller-side by default.** The child keeps running and keeps using capacity until it finishes; its response is then dropped. With `cancel_on_timeout` on the call, a cancellation message travels over the channel; when it arrives, the child ends with `cancelled`, releasing what it holds. Children of a cancelled request are cancelled the same way (recursively). A cancelled request sends no response. A cancellation that reaches a request that already ended has no effect.
- **S6.5** `retries n backoff b`: after a failed attempt (`timed_out`, `error`, `dropped`, `crashed`), wait `b`, then make a new attempt (new child, `attempt += 1`, same lineage site). Up to `n` retries. The result is the last attempt's result. Retried attempts count toward offered load and amplification metrics.
- **S6.6** Group selection happens once per attempt, at send time:
  - `round_robin`: per-caller-instance counter over *up* members, in canonical order.
  - `random`: uniform over up members (keyed RNG, site = group).
  - `least_loaded`: minimum `(busy + queued)` at selection time; ties go to the lowest canonical id.
  - `weighted`: like random, with weights.
  - `hash(expr)`: `H(value) mod |members|` over **all** members (up or down; a down member gives `crashed`).
  - If no member is up: the attempt fails immediately with `dropped(no_backend)`.
  - A replicated service called by its bare name behaves as the implicit group `name[*] balance round_robin`.
  - Declarations are order-independent: names can be used before they're declared in the file.
- **S6.7** `all { … }` waits for every child. `quorum k { … }` resumes when k children succeed or when success becomes impossible; the remaining children are then handled as in S6.4 (caller-side by default). The result is one value: `ok` if all (or k) children succeeded, otherwise the outcome and code of the first failure; `latency` counts from the first call, `attempts` is the number of children. A `timeout` on the block limits the whole fan-out.
- **S6.8** `send` (fire-and-forget) creates a child whose response, if any, is discarded.

## 7. Channels

- **S7.1** A message on channel `a→b` sent at `t` arrives at `t + serialization + latency`. `serialization = size / bandwidth`; messages on a channel with bandwidth serialize in FIFO order (`next_free` time). `latency` is sampled per message.
- **S7.2** Channels are **not FIFO** by default: sampled latencies may reorder messages. `fifo` on a link forces arrival ≥ the previous arrival.
- **S7.3** Loss: with probability `loss`, a message is lost; nothing arrives. A call over a lossy channel without `timeout` is a compile warning (W0604) because it can wait forever.
- **S7.4** A message is delivered only if the channel is up **at send time and at arrival time**. Otherwise it's lost.
- **S7.5** Channel resolution, from most to least specific: explicit `link` → zone latency matrix → `default link` → compile error E0201.
- **S7.6** Within one instance (a handler calling its own service) the channel delay is zero.

## 8. Stores (v1.1)

- **S8.1** A store holds items in FIFO order up to `limit`.
- **S8.2** `put s(item)`: if there's room, append; if a getter is waiting, hand it the item and schedule its `Granted` resume at `now`. If full: `on_full drop` (default) → the put fails with `full`; `on_full block` → the putter waits in a FIFO put-queue.
- **S8.3** `get s [timeout d]`: if non-empty, take the head; else wait in a FIFO get-queue.
- **S8.4** `get s batch n within d`: resume when n items are available or `d` has passed since the get started, with whatever is available (at least 1); with none, the first item to arrive is taken. The result is the number of items taken.

## 9. Keyed state (v1.1)

- **S9.1** `map<K,V>` with optional `lru N` and/or `ttl d`. LRU order is updated by `get`/`put`. TTL is checked lazily on access, with the expiry time computed at `put`. Keys are integers; `get` of a missing or expired key returns V's zero. An expired entry keeps its LRU slot until an operation touches it or it is evicted.
- **S9.2** Map operations are non-blocking and take zero time. Iteration over maps isn't available (it would invite order-dependence).

## 10. Sources, control processes and parameters

- **S10.1** Open sources schedule arrivals by their inter-arrival distribution, drawn with the source's keyed stream; arrival k uses counter `(k)`.
- **S10.2** Closed sources (`closed users N think d`) start N users at t=0 (staggered by one think time each); each user sends, waits for completion, thinks, repeats.
- **S10.3** `every Δ { … }` runs at `Δ, 2Δ, …` as a process with no request. It can read metrics windows (`util(x, last: 1m)`) and use `set`.
- **S10.4** `set x.attr = v [after d]` takes effect at `now + d`. Capacity changes follow S4.4. Adding replicas creates instances (fresh state) that join groups at that moment. Removing replicas marks the highest-index instances *draining*: no new requests; they finish the ones they have. A group keeps at least one active replica. Several pending `set … after` changes apply in time order, each with the value it computed.

## 11. Faults

- **S11.1** `crash i [for d]`: at the crash time, instance `i`:
  - ends every in-flight request it is handling with `crashed` (their callers see the failure only when their own timeout fires, since no response is sent),
  - drops every queued request with `dropped(crashed)`,
  - releases all resources held by its activations,
  - discards responses and messages arriving while it's down,
  - its pending outgoing calls are abandoned (their responses are discarded later).
  - Root requests are the exception: their source is a client at zero distance (S2.4), so it learns at once. Roots running at the crash end `crashed`; roots queued or arriving while the instance is down end `dropped` with code 502. Their latency counts toward availability, not toward the latency histograms.
- **S11.2** On restart (after `d`), the instance comes back with **fresh** state (`state persistent` on the service keeps state across crashes). Capacity is fully free.
- **S11.3** `crash zone z` crashes every instance placed in `z` and takes down every channel touching `z`.
- **S11.4** `partition {A} | {B} [for d]` takes down every channel between the two sets (both directions). Messages follow S7.4.
- **S11.5** `slow link a->b xk` multiplies sampled latency by k for messages *sent* during the window.
- **S11.6** Faults at the same timestamp apply in declaration order, before any other event at that time (they're scheduled first, at load time).

- **S11.6** Failure detection: with `detect D` on a service, balancers treat each of its instances as it was D ago: a crashed instance keeps receiving requests for D (they are dropped on arrival; callers learn by their timeout), a restarted one gets none for D. Without `detect`, balancers know at once.
- **S11.7** Gray failures: `errors p on X` makes each request arriving at X fail with error 500 at once, with probability p (a keyed draw per request and attempt); several active faults combine as independent failures. `slow X xF` multiplies the duration of every `work` and `sleep` started at X by F (products of active factors).

## 12. Cancellation by generation

- **S12.1** Every process and every timer has a `gen`. Each scheduled event carries the `gen` its target had when it was scheduled.
- **S12.2** When an event is popped and its `gen` differs from the target's current `gen`, the event is discarded with no effect, except for the trace at level `events`.
- **S12.3** `gen` increments when a process resumes (winning race in S3.5), on cancellation, and on crash. The VM increments it on resume only if another wake-up of the same wait is still pending; without one the increment would change nothing observable except trace generations.

## 13. Determinism and observation

- **S13.1** Randomness comes only from keyed streams: `key = H(seed, site)`, `counter = (root_id, lineage, attempt, sample#, inner#)` (VM.md §5). A child's lineage mixes the parent's lineage, the call site, the attempt and the *visit* of that site by the calling process (0 the first time; a worker's `while true` or a `repeat` visits a site again), so every call in a loop draws fresh numbers while retries of one call share its visit. The first visit keeps the lineage it always had. Sites are stable names (`api/Checkout/work#1`, `link api->db`, `source users`, `group dbs`). Processes without a request (control processes) use `(tick index, draw#)`.
- **S13.2** Floats: IEEE-754 binary64, no FMA contraction, transcendental functions only from the bundled `simrun::math` (fdlibm algorithms built from IEEE basic operations; < 1 ulp error), so results don't depend on the platform's math library.
- **S13.3** The VM doesn't iterate unordered containers. All choices among equals use the lowest canonical id.
- **S13.4** **Observation is passive.** Metrics, `record`, `count`, `log` and tracing never change state, the event set, `seq`, or RNG counters. The trace level doesn't change results (CI-checked).
- **S13.5** A run is a pure function of `(IR, seed, scenario, params, vm_version, limits)`.

## 14. Termination

- **S14.1** A run ends at the first of: the horizon reached (events at exactly `horizon` are processed), the event set empty, a `stop when` condition true (checked after each event), or a limit/runtime error.
- **S14.2** On a limit or error the run keeps its statistics up to that time and reports `status: "error"`.

## 15. Metric definitions

| Metric | Definition |
|---|---|
| Latency | S2.4, for requests created after warm-up, over `ok` responses only: failures count against availability, not latency, so a latency SLO can be met while availability collapses (read the two together) |
| Throughput | Root requests ending `ok` per second, after warm-up |
| Availability | `ok` / all root requests ended after warm-up |
| Error rate | 1 − availability, split by outcome |
| Utilization | Time-average of `busy / capacity` (with capacity changes integrated over time) |
| Queue length | Time-average and max of `|Q|` |
| Amplification | Child attempts per root request, per call site |
| Cost | Per hour of the measured window (after warm-up): Σ instances price/h × time active (spare replicas of an autoscaled service count only while active) + Σ requests handled × price per request, ÷ window hours. A month is 730 h. Budget verdict: the cost against `budget` (`met`/`violated` for one run; on the 95% interval over replications, `uncertain` when it straddles the limit) |

## 16. Resilience

- **S16.1** Circuit breaker, per (breaker, calling instance): *closed* records each call's outcome when its response arrives or its caller's timeout fires (a timeout is a failure), over a sliding `window`; when the window holds ≥ `min_calls` outcomes and ≥ `failure_rate` of them are failures, it opens. *Open*: a call through it ends at once with error 503 and is never sent (and counts as short-circuited). After `open`, the next call is a probe (*half-open*; others are refused): its success closes the breaker, its failure reopens it for another `open`.
- **S16.2** Rate limit: a token bucket per instance, refilled at the rate up to `burst` tokens, full at the start; an arriving request takes a token or ends at once with error 429 (before any admission or work).

## 17. Replicated data

- **S17.1** A `data` declaration has one copy per instance of its service. Each copy maps keys to versions (a global write sequence number and a time); the dataset also keeps, per key, the latest *acknowledged* version.
- **S17.2** `write d[k]` at time t, leader mode: fails (code 502) if the leader's instance is down or a failover is in progress, or if fewer than `sync` followers are up; otherwise the leader and the first `sync` live followers (by index) hold the new version at t, it is acknowledged, and each other copy receives it after a `replication` delay (one draw per copy). Quorum mode: fails if fewer than N copies are up; otherwise N live copies (a keyed random choice) hold it at t and the others after the delay. Copies of a down instance are applied when it restarts.
- **S17.3** `read d[k]`: `leader` reads the leader's copy (fails without one); `quorum N` reads N live copies and returns the newest (fails if fewer are up); `any` reads the local copy if the code runs on an instance of the dataset, else one live copy at random. The read is *stale* if the dataset's acknowledged version of k is newer than the one returned; staleness = t − that version's time.
- **S17.4** Leader failover: when the leader's instance crashes, an election is due `failover` later (if the leader is back by then, it stays). The live copy holding the most acknowledged versions becomes leader; every acknowledged version it lacks is *lost* (counted) and the dataset's history reverts to the new leader's. A delayed copy whose leader is down when it would arrive is never applied (it was never shipped). Live followers, and copies restarting later, take the new leader's state.

## 18. Topics

- **S18.1** `publish t(k)` appends a message to partition hash(k) mod partitions of every subscription of t.
- **S18.2** `receive s` waits until the subscription can deliver: from the partitions in round-robin order, the first waiting message of a partition that (when ordered) has no message in flight. The receiver resumes with the message's handle; the message is in flight until its visibility deadline.
- **S18.3** `ack m` ends the message (a late ack, after a redelivery, does nothing); `nack m` makes it deliverable again at once.
- **S18.4** At the visibility deadline of a delivery still in flight, or on `nack`, the message goes back to the head of its partition, unless it has been delivered `max_deliveries` times: then it is dead-lettered. Every delivery after the first is a duplicate. A crashed consumer's message simply reaches its deadline.

## 19. Checks

- **S19.1** `assert c "m"`: when c is false, a violation of m is recorded (count, first time, first request); the process continues.
- **S19.2** A `check` target compares a run-level count (or `stale_share`, stale reads ÷ reads) with a value when the run ends. Over replications, a check holds only if it holds in every replication.

## 20. Conformance suite

`tests/conformance/Sx.y-<name>/` contains `model.sim`, `expected.trace` (exact event list at level `events` for a small horizon) and `expected.summary.json`. Every numbered rule above has at least one case. Examples:

| Case | Checks |
|---|---|
| `S1.2-same-time-order` | Two arrivals at the same tick are served in scheduling order |
| `S4.4-capacity-decrease` | Lowering cores from 4 to 2 with 4 busy doesn't preempt; the next grant happens after two releases |
| `S6.4-timeout-keeps-working` | The callee still finishes and uses capacity after the caller times out |
| `S6.4-cancel-propagates` | With `cancel_on_timeout`, grandchildren end `cancelled` |
| `S7.4-partition-in-flight` | A message sent before a partition and arriving during it is lost |
| `S11.1-crash-releases` | The resources of a crashed holder are released and the next waiter is granted |
| `S13.4-observation-passive` | Same state digest at all trace levels |

{% endraw %}
