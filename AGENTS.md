---
title: "Connecting an agent"
---
{% raw %}
# Connecting an agent

SimRUN speaks the [Model Context Protocol](https://modelcontextprotocol.io) over stdio:
`python -m simrun mcp`. Any MCP client can start it; Claude Code and Claude Desktop are shown
below. What the agent gets is described in [MCP.md](MCP.html).

## 1. Install

SimRUN needs Python 3.12 or later. Wheels are published for Windows (x64), Linux (x64) and macOS
(Apple silicon) at <https://aradhya2708.github.io/simrun-site/wheels/>; the landing page's
install section gives the exact command for your platform. Install into a virtual environment
of its own.

On Windows (PowerShell):

```powershell
py -m venv $HOME\.simrun-venv
```
```powershell
& $HOME\.simrun-venv\Scripts\pip install https://aradhya2708.github.io/simrun-site/wheels/<the win_amd64 wheel>
```

On Linux and macOS:

```sh
python3 -m venv ~/.simrun-venv && ~/.simrun-venv/bin/pip install https://aradhya2708.github.io/simrun-site/wheels/<the wheel for your platform>
```

The environment's interpreter, which the steps below call `PY`, is
`$HOME\.simrun-venv\Scripts\python.exe` on Windows and `~/.simrun-venv/bin/python` elsewhere.
Install the wheel by its URL, not by name: `simrun` on PyPI is an unrelated project.

The wheel carries the docs, examples, schemas and the standard library, so the server needs
nothing else. (Building from source instead needs a C++20 compiler and a Python built with the
same toolchain; see the README, "Building the Python package".)

## 2. Check it before you connect anything

```powershell
PY -m simrun mcp --check
```

It runs the handshake, lists the tools and resources, reads the quickstart and the standard
library, and checks and runs a small model, one line per step. `ready` at the end means a
client will work; a `FAIL` line says which step broke.

## 3. Connect

Runs are stored in a workspace: `--workspace DIR`, else `$SIMRUN_HOME`, else `./.simrun` in
the directory the client starts the server in. Pick a fixed one so runs and experiments survive.

**Claude Code** (once per machine; `--scope project` writes `.mcp.json` for a repository instead):

```powershell
claude mcp add simrun --scope user -- PY -m simrun mcp --workspace "$HOME/simrun-runs"
```

**Claude Desktop**: add to `claude_desktop_config.json` (Settings → Developer → Edit Config), with
your own paths:

```json
{
  "mcpServers": {
    "simrun": {
      "command": "C:/Users/YOU/.simrun-venv/Scripts/python.exe",
      "args": ["-m", "simrun", "mcp", "--workspace", "C:/Users/YOU/simrun-runs"]
    }
  }
}
```

**Any other client**: command `python -m simrun mcp`, transport stdio, newline-delimited
JSON-RPC; protocol versions 2025-06-18, 2025-03-26 and 2024-11-05.

## 4. A first prompt

> Use the simrun tools. Model a checkout API (4 cores, 1 ms of work per request) in front of a
> `postgres()` from the standard library, at 600 requests/s, with an SLO of p99 < 50 ms and
> 99.9% availability. Add a scenario where the database loses half its cores for 20 s. Run both
> with replications, tell me which SLOs hold, and compare 4 vs 8 database vCPUs with an
> experiment. Cite the findings and give me the ADR.

The server's instructions steer the agent through the loop: read `simrun://docs/quickstart`, write
the model, `simrun_check` until it's clean (and read the echo), `simrun_run` with replications,
dig in with `simrun_query` / `simrun_sql` / `simrun_view`, compare with `simrun_experiment`. The
prompts `design_system`, `investigate_run` and `review_design` package common requests.

`docs/SHOWCASE.md` shows a scripted session of exactly this loop, with the real output.

## 5. Designing a system for someone, end to end

The flow a person sees in their own LLM client (Claude Code, Claude Desktop, any MCP client); no
web app is involved. The prompt `design_system` drives it (clients without MCP prompts can read it
as `simrun://prompts/design_system`).

> I want to build a ticket-booking site for about 200k users. On-sale days are 5× busier. Keep
> it under 1,500 a month.

1. **Intake.** The agent passes what it understood to `simrun_intake`. Facts a design can't do
   without (what the system does, how many users or requests, the budget) come back as questions
   in `ask`; facts with a default that moves the result (requests per user, peak size and
   duration, p99, availability, failures to survive) come back in `confirm`. The agent asks both in
   **one** message, the person answers or says "use your defaults", and the agent calls
   `simrun_intake` again with `confirmed: true`. Nothing is invented: a missing budget is asked
   for, not guessed. A ready brief gives the load (69/s average, 347/s at the peak), the scenarios
   to test (`normal`, `peak`, `zone_loss`, `peak_zone_loss`), `.sim` snippets (load from
   `users(…)`, SLOs, both budgets, scenarios) and an experiment spec fragment (budgets per
   scenario, `time_share` for the peak). It is stored as `b_…`.
   - Load that doesn't follow the number of users (drivers sending locations at a fixed 12.5k/s,
     devices reporting every minute) goes in `extra_workloads`, each with its rate (average or
     `peak_requests_per_second`), its request type and, if it differs, its own `p99_ms` and
     `availability`. It is added to the derived load and gets its own workload and SLO snippets.
   - Pass `sensitive_data`, `consistency` and `durability` as their own fields; anything else goes
     in `notes`, which the document's brief shows as given.
2. **Design and refine.** The agent writes a modest first model from the snippets, checks and
   runs it, follows the findings (bottlenecks, timeouts, failures, cost), and compares two or three
   real alternatives with `simrun_experiment`, whose recommendation is the cheapest design that
   meets every SLO and budget in every scenario. An undecided variant's `next_step` asks for more
   seeds; when it names request types with few requests per run, lengthen the horizon (or the
   fault window) instead.
3. **Present.** `simrun_design` (experiment id, brief id, a short `title` and the sections the
   agent writes) writes the design document (OUTPUTS §8): `design.html`, a page for engineers to
   open in a browser, and a one-screen Markdown summary that the tool returns for the agent to
   show in chat, with the path of the page. The page leads with the verdict (*Fails 2 of 7
   requirements: in zone loss*) and the key numbers (all-in cost against the budget, load,
   worst p99 and availability, the busiest part), then:
   - **Overview:** the chosen design, why it was chosen, and the designs compared.
   - **Architecture:** a diagram by tier with an icon per component, replicas and zones, size,
     peak utilization and traffic on each connection. Name components in the model with `label`,
     `kind` and `provider` on services and processes, and `label` on topics and stores
     (LANGUAGE §5), so the diagram says "Payment provider", not `pay`.
   - **Key flows:** the busiest request and the two that do the most (outside calls, messages),
     step by step, with branch shares and what a failed step returns.
   - **Requirements:** one row per requirement: target, worst result, the scenarios where it fails.
   - **Scenarios**, **Failures and limits** (each issue once, with the scenarios it appears in;
     the busiest resources and their headroom), **Data and correctness**.
   - **Capacity and cost:** simulated compute (scaled to the full load when the model is one cell),
     calculated storage and egress, all in against the person's budget.
   - **Engineering design:** the agent's sections (API, data model, security, observability,
     deployment, disaster recovery); missing ones are listed.
   - **Risks** and an **Appendix** (assumptions, coverage, evidence ids, all reproducible).

   From the command line: `simrun design x_… --brief b_…`.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `ImportError: DLL load failed` / `No module named simrun._core` | The Python isn't MSYS2's 3.12, or the wheel was built for another Python. Use the same Python to build and run. |
| The client shows no tools | Run `simrun mcp --check` with the exact command the client uses; a FAIL line or a Python error points at the problem. The server writes logs to stderr only. |
| Tool error `unknown argument(s) …` | The message lists what the tool takes; the agent usually corrects itself on the next call. |
| Runs are slow | `simrun --version` shows the core's build type; a Debug core is several times slower than Release. |
| Results vanish between sessions | The workspace defaults to `./.simrun` in the client's working directory: set `--workspace`. |

{% endraw %}
