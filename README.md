# points-router

Works out how to pay for an award with credit-card points. It reads a transfer graph (bank currency to airline or hotel program, with ratios and dated transfer bonuses) and your local wallet of balances. It then lists every way to cover an award's points cost, or every program you can reach and how many points you could get there. You can use it from the command line or call it from an agent through a local MCP server over stdio.

Scope:

- Only one hop: bank currency to program. It does not chain program-to-program transfers.
- No live award availability, no scraping and no network calls. Award prices are an input you supply.
- Transfer data can go stale. Check the issuer's page before you move points, because transfers can't be undone.
- Not affiliated with any card issuer or loyalty program. Program names belong to their owners. This is not financial advice.

## Requirements and install

Node.js 20 or newer.

```sh
git clone https://github.com/Arshwyn/points-router.git
cd points-router
npm ci
```

Runtime dependencies: `@modelcontextprotocol/sdk` (MCP server), `yaml` (data files) and `zod` (MCP tool schemas; the SDK requires it as a peer dependency).

## Wallet setup

Balances live in a YAML file outside the repo. Copy the example and enter your own numbers:

```sh
mkdir -p ~/.config/points-router
cp examples/wallet.example.yaml ~/.config/points-router/wallet.yaml
```

```yaml
balances:
  amex_mr: 100000          # a bank currency id from data/transfer-graph.yaml
  delta_skymiles: 10000    # or a program id, for points already in that program
```

The wallet path is resolved in this order:

1. `--wallet <path>` (CLI only)
2. the `POINTS_ROUTER_WALLET` environment variable
3. `$XDG_CONFIG_HOME/points-router/wallet.yaml`, or `~/.config/points-router/wallet.yaml` if `XDG_CONFIG_HOME` is unset

Balances must be whole numbers of 0 or more, and keys must be ids from the transfer graph. `wallet.yaml` and `*.wallet.yaml` are git-ignored, so a real wallet copied into the checkout is never committed.

## CLI

```sh
npx points-router solve --program delta_skymiles --points 62000 --fees 5.60
npx points-router reachable
npx points-router validate
```

You can also run `node bin/points-router.js ...`, or `npm link` to put `points-router` on your PATH.

| Option | Meaning |
|---|---|
| `--program <id>` | target program (`solve`) |
| `--points <n>` | award cost in program points (`solve`; a whole number up to 9,007,199,254,740,991) |
| `--fees <amount>` | cash fees, shown alongside each option (`solve`) |
| `--date YYYY-MM-DD` | evaluate bonuses and data age as of this date (default today) |
| `--include-unverified` | also use partners marked `verified: false` that have a ratio |
| `--wallet <path>` | wallet file (see the path order above) |
| `--json` | print JSON, in the same shape the MCP tools return |

Each command accepts only its own options: `validate` takes `--date` and `--json`; `reachable` takes `--date`, `--include-unverified`, `--wallet` and `--json`. Any other option is a usage error.

Exit codes: `0` ok (including "cannot be funded", which prints the shortfall), `1` data or input error (bad wallet, unknown program, invalid graph), `2` usage error.

Example, using the placeholder balances in `examples/wallet.example.yaml`:

```
Fund 62,000 delta_skymiles (Delta SkyMiles) + 5.60 cash fees, as of 2026-12-05

#1  62,000 points debited, 2 sources, transfer time: 48 hours (estimated)
    existing delta_skymiles balance: use 10,000
    amex_mr -> delta_skymiles: debit 52,000, receive 52,000 (ratio 1:1; time 48 hours (estimated))
    after: aa_aadvantage 20,000; amex_mr 48,000; capital_one_miles 50,000; delta_skymiles 0

#2  62,000 points debited, 1 source, transfer time: 48 hours (estimated)
    amex_mr -> delta_skymiles: debit 62,000, receive 62,000 (ratio 1:1; time 48 hours (estimated))
    after: aa_aadvantage 20,000; amex_mr 38,000; capital_one_miles 50,000; delta_skymiles 10,000
```

## MCP server

`npm run mcp` (or `node src/mcp-server.js`) starts an MCP server on stdio. It has no network listener and no auth: it only answers the client that started it. It offers two tools, which return the same JSON as `--json`:

- `solve_award_funding`: `program`, `points`, optional `fees`, `date`, `include_unverified`
- `reachable_programs`: optional `date`, `include_unverified`

The wallet path comes only from `POINTS_ROUTER_WALLET` or the default; the tools never take a file path. Example client config:

```json
{
  "mcpServers": {
    "points-router": {
      "command": "node",
      "args": ["/path/to/points-router/src/mcp-server.js"],
      "env": { "POINTS_ROUTER_WALLET": "/path/to/your/wallet.yaml" }
    }
  }
}
```

## Data file: `data/transfer-graph.yaml`

```yaml
schema_version: 1
currencies:            # transferable bank currencies
  - id: capital_one_miles
    name: Capital One miles
    source_url: https://...      # issuer page the values came from
    verified_on: "2026-12-05"
    min_transfer: 1000           # optional: only if the issuer states it
    increment: 1000              # optional: only if the issuer states it
programs:              # airline and hotel programs
  - { id: delta_skymiles, name: "Delta SkyMiles", kind: airline }   # kind: airline | hotel
partners:              # one edge per currency -> program
  - from: amex_mr
    to: delta_skymiles
    ratio: { from: 1, to: 1 }    # whole numbers: 2:1.5 is stored as 4:3
    transfer_time: null          # free text such as "instant"; null = not stated
    verified: true
    source_url: https://...
    verified_on: "2026-12-05"
    min_transfer: 1000           # optional, overrides the currency's
    increment: 1000              # optional, overrides the currency's
    notes: "..."                 # optional
    bonuses:                     # optional, dated transfer bonuses
      - { multiplier: 1.3, starts: "2026-01-01", ends: "2026-01-31", source_url: https://..., verified_on: "2026-01-01" }
```

Ids are lowercase `[a-z0-9_]` and unique across currencies and programs, since the wallet uses both. A `verified: false` edge may have no ratio. Such an edge is recorded so you know the partnership exists, but it is never used, even with `--include-unverified`.

`--include-unverified` only changes results when the data has `verified: false` edges that have a ratio. The committed data has no unverified edges at present, so the flag currently has no effect.

American AAdvantage and Delta SkyMiles are included as programs you can hold balances in. They get an inbound edge only where an issuer page confirms one.

## Data verification

All data comes from authoritative pages: the card issuer's own public pages (including its transfer page), or the receiving program's official page when it states the transfer ratio for that issuer's currency in the same market. Third-party sites, blogs and memory are never used as sources.

1. Open the issuer's page and find the partner. Record only what the page states: the ratio, the transfer time, and any minimum or increment.
2. If the page states the ratio for that partner, set `verified: true`, set `source_url` to that page and set `verified_on` to today.
3. If the page lists the partner but doesn't state its ratio, either leave the entry out or add it with `verified: false` and no `ratio`. Never fill a value in from elsewhere. A value the page doesn't state stays absent: `transfer_time: null`, no `min_transfer`, no `increment`.
4. Add a transfer bonus only when the issuer publishes it with an end date. Give it its own `source_url` and `verified_on`. An expired bonus does no harm, since it is ignored after `ends`, but delete it when you next edit the entry.
5. Run `npx points-router validate`. It fails on structural problems: unknown or duplicate ids, ratio parts that aren't positive whole numbers, bad or future dates, a verified entry without an `https://` source, a bonus multiplier below 1, or a bonus that ends before it starts. It warns, without failing, on entries verified more than 90 days ago. Re-check those against the issuer page and update `verified_on`.

The committed data was verified against the issuers' US pages on the date in each entry. Amex ratios, minimums, increments and estimated transfer times come from the Membership Rewards transfer page, which shows them for each partner. No transfer bonuses are recorded, because the source pages list none. To see the current counts, run `grep -c 'verified: true' data/transfer-graph.yaml` (and the same for `false`).

## Solver rules

- **Transfer math.** The amount taken from the bank currency is rounded up to the edge's `increment` (or else the currency's), and is never less than `min_transfer`. Both apply only when recorded. Points received = `floor(debit × to / from × multiplier)`, in exact integer arithmetic.
- **Bonuses.** A bonus is active when `starts <= date <= ends` (inclusive; `starts` is optional). If more than one is active, the highest multiplier applies. Each option shows which bonus it used.
- **Which options are listed.** Every set of funding sources that can cover the cost, where dropping any one transfer would leave it short. Funding sources are the program's own balance and each usable bank currency. This includes the existing balance alone, a single transfer, splits across currencies, and the existing balance topped up by transfers. The balance is never counted as redundant, so a top-up is listed even when one transfer could pay for the whole award.
- **Allocation within a set.** The program's own balance is used first, then transfers in order of best effective rate. Each source covers as much of what is still needed as its balance allows, never more, with the amount rounded up to its increment. Any surplus is reported as overshoot and stays in the program.
- **Ranking.** Fewest total points taken from the wallet (all balances added together), then fewest bank-currency points, so equal-cost options that keep flexible points rank first. Then fewest sources, then speed: no transfer, then instant, then a stated time, then unknown.
- **Shortfall.** When no set covers the cost, the result has no options, and `shortfall` gives the best achievable total and the amount missing.
- **Reachable.** For each program: the existing balance, plus each usable currency's full balance converted at the active bonus (rounded down to the increment; 0 below the minimum). This is a per-program maximum that assumes every source goes to that program alone, so the totals across programs cannot all be had at once.

Why integer ratios: 2:1.5 or 5:3 kept as floats would sometimes lose a point to rounding. Whole-number pairs, and multipliers scaled to integers, keep `floor()` exact.

## Tests

```sh
npm test
```

Solver and transfer-math tests use their own fixture graph in `test/fixtures/`, so data updates don't break them. Further tests check that the committed graph and example wallet pass validation, and exercise the CLI and the MCP server (started over stdio with a fixture wallet).
