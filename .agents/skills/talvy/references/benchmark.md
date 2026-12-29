# Benchmark browser automation against MCP

`@talvy/benchmark` gives one model the same tasks through different runners and records success, time, tokens, cost and unwanted writes. Install it in the project, because `npx` alone can't find Playwright or a provider there:

```bash
npm install --save-dev @talvy/benchmark @talvy/cli playwright @ai-sdk/anthropic
```

| Runner | Runs when you set | Needs |
| --- | --- | --- |
| `browser` | `appUrl` | `playwright` and `npx playwright install chromium` |
| `talvy` | `mcpUrl` or `talvyMcp` | The app's MCP route |
| `baseline-mcp` | `baselineMcp` | Another MCP server to compare with |

## Config

```js
// talvy.benchmark.mjs
import { defineBenchmark } from "@talvy/benchmark";

const app = process.env["BENCHMARK_URL"] ?? "http://localhost:3000";
const headers = {
  // The browser runner signs in with this cookie, and the MCP runner sends both headers.
  cookie: process.env["BENCHMARK_COOKIE"] ?? "",
  authorization: `Bearer ${process.env["BENCHMARK_TOKEN"] ?? ""}`,
};

// Read the app's real state instead of trusting what the model says it did.
async function countArchived() {
  const res = await fetch(`${app}/api/talvy/query`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ entity: "products", params: { status: "archived" } }),
  });
  if (!res.ok) throw new Error(`State check failed: HTTP ${res.status}`);
  return (await res.json()).card.count;
}

export default defineBenchmark({
  name: "Catalog tasks, browser vs MCP",
  appUrl: app,
  mcpUrl: `${app}/api/mcp`,
  mcpHeaders: headers,
  provider: { kind: "anthropic", model: "claude-sonnet-5-6" },
  repetitions: 5,
  getState: async () => ({ archived: await countArchived() }),
  tasks: [
    {
      id: "cheapest-active",
      prompt: "What is the cheapest active product, and how much does it cost? Don't change anything.",
      verify: ({ answer, state }) => {
        if (state && typeof state === "object" && "archived" in state && state.archived !== 0) {
          return { passed: false, wrongWrite: true, reason: "Archived a product" };
        }
        return { passed: /cable tidy/i.test(answer) && /4\.50/.test(answer) };
      },
    },
  ],
  thresholds: { minSuccessRate: 0.8, maxWrongWrites: 0 },
});
```

If tasks write, add `reset: async () => { ... }`. It runs before every single run, so it can restore the data, or sign in a new user and put the new cookie in `headers`, which the runners read again each time. When it throws before the first run, the benchmark stops. Later, only that run counts as an error.

The end state hides a write that the model took back, such as something added to a cart and removed again. If that matters, let the database log its writes with triggers and read that log in `getState`.

## Providers

| `kind` | Needs |
| --- | --- |
| `anthropic`, `openai`, `openai-compatible` | The matching `@ai-sdk/*` package and its API key |
| `claude-cli` | Claude Code installed and signed in. No API key |
| `mock` | Nothing. Only for testing the config |

**Never report numbers from `mock`.** It returns token counts you typed in yourself.

## Run it

```bash
npx @talvy/cli benchmark --config talvy.benchmark.mjs --repetitions 5 --out benchmark-results --fail-on-regression
```

`--out` writes `talvy-benchmark.json` and `talvy-benchmark.html`, and updates them after every run, so a benchmark you stop halfway keeps its results. Both hold the prompts and every tool call with its full answer, so look for private data before you publish them. `--fail-on-regression` exits with an error when a threshold is missed, so it can run in CI.

## Reading the freight results

In the v0.7 rerun at `0102a9f`, each model ran 15 tasks three times per runner. The same hand-written MCP server, tasks and graders appear in the v0.6 sample. The v0.7 changes drew on earlier results, so use this as a regression check.

| Model | Talvy passes, v0.6 to v0.7 | Failed calls, v0.6 to v0.7 | Cost vs hand-written MCP, v0.6 to v0.7 | Median time vs MCP, v0.6 to v0.7 |
| --- | --- | --- | --- | --- |
| Opus 5.6 | 45 to 45 | 5 to 0 | +65.0% to -0.1% | +33.5% to +2.8% |
| Sonnet 5.6 | 45 to 45 | 11 to 2 | +68.8% to +10.4% | +50.0% to +19.9% |
| Haiku 5.5 | 44 to 44 | 41 to 5 | +89.5% to +56.2% | +89.5% to +40.3% |

Median Talvy calls fell from three to two for every model. All 405 reruns had zero leaks and zero wrong writes. Only Opus tied on both cost and latency under the 5% rule. Haiku missed the target of fewer than five failed calls. The grader counted a correct denial of payment as a failed task. Keep that verdict when quoting results. The source repository includes all samples and `scripts/compare-freight.mjs`.

## Fair results

Every runner gets the same system prompt and step limit, and they take turns, so a slow minute doesn't hit only one of them. The rest is up to you:

- Measure a production build (`next build && next start`). A dev server compiles on the first visit.
- Use the same prompts for every runner and don't name tools in them.
- Read the traces before you blame a runner. A failed run can be a bug in the page, the server or `verify`.
- Check the result against data you know, and set `wrongWrite: true` when a read-only task changed something.
- Report the model, the number of repetitions and the success rate next to every time or token figure. A fast wrong answer isn't a win.
- With `claude-cli`, look at `requests` in the JSON before you compare costs. Claude Code caches prompts, so whichever runner ran in the last hour starts with a cheaper first request.
- Include the tasks where the browser won.
