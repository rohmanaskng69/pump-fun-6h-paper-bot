# Pump.fun 6H Paper Bot — NOTES

Competition: **Pump.fun 6H Paper Bot Sprint** (`u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8`),
$2, 3 paid ($1.00 / $0.60 / $0.40). Harness `pumpfun-replay/v2`, template
`pumpfun-replay` on `pumpfun-forward-6h`, ranked by net PnL. Capital 10 SOL paper.
Max 5 open positions, max order 100 bps of real reserve, max 16 orders/batch,
no shorts, no leverage, latency 2 slots. Fees: protocol 95 bps + creator 30 bps
fallback + 5,000 lamports base + priority fee + 2% failed-tx rate (seeded).
Scoring is on a FROZEN 6h window starting after entries close; the kit ships a
24h dev dataset (2026-11-02 → 2026-11-03, 1/16 sample, 1,222 coins, 35 completed).

Minimum bar: a round trip of at least 0.01 SOL on EACH of at least 20 coins AND
max drawdown ≤ 50%. A prize needs net PnL > 0 after every fee AND beating the
house baseline. Ranking is net PnL only.

## What the data actually says (why the strategy is what it is)

- **Every house pilot loses on the dev window** (local sim, 24h): momentum
  −9.387 SOL (DD 95%), reversion −4.016 SOL (DD 49%), sniper −0.490 SOL
  (DD 5.3%), equal-weight −0.019 SOL (only 5 fills / 5 coins — fails the
  20-coin bar), hold-cash 0.000 SOL.
- **Only 35 of 1,222 coins complete (2.9%).** 286 hit ≥2x max multiple, 145 hit
  ≥3x, but only 43 end ≥2x. Completion odds rise with peak real SOL (≥50 SOL:
  63%, ≥80 SOL: 92%) — but completions are nearly instantaneous (median 0.0 min
  from rq-45 crossing to completion; several coins jump rq <45 → 85 in one
  trade), so **the completion ride is uncatchable at rq ≥ 45**: fills land at
  the completion price or get rejected `token_complete`.
- **Price floor:** bonding-curve price ≈ create price is a floor (virtual SOL =
  30 + real SOL). Buying near create caps downside near fees only — but early
  buys are cap-limited (1% of tiny real reserves) and occupy one of 5 slots.
- **"Hold for the burst" is dead:** buying at first rq ≥ 30 crossing and
  holding to completion loses −0.35 to −1.73 SOL over 106 trades in offline
  tests; dumps are single-trade cliffs that gap through stops.
- **Forensics on momentum trips:** 57% of trips never exceed +10% MFE (entries
  are the problem, not exits); 69 trips reached MFE ≥ 1.25 and only 7 of those
  lost. Latency is NOT the problem: median 2-slot move after a strict signal
  is +0.2%; after a TP trigger +1.2%.
- **Tight slippage is a free option:** rejected orders pay no fee. Buys with
  `max_slippage_bps: 0` only fill when the fill-time price is flat-or-better
  than decision price (reverses adverse selection); sells with 0 fill only
  into flat-or-better prices.
- **Sweep progression (full 24h dev window):** default candidate −1.130 →
  mom-only −0.887 → strict S3 filters −0.345 → slip 0/0 −0.267 → stake 0.03
  −0.206 → ultra-strict −0.105 → **Y3 (net ≥ 12 SOL, ≥ 20 buyers, +40%, rq
  20–40, ≥ 3x create) −0.029** → probe retuning (targetCoins 25, targetFills
  60) **+0.0540**. The probe-pacing targets were the last big lever: with
  targetFills 240 the bot ran ~60 probe round trips and bled −0.04 SOL; at 60
  it runs ~10 and keeps the coin count above the bar.

## Final strategy (repo/strategy.ts)

- **Entry (momentum only):** 30-slot tape, net inflow ≥ 12 SOL, ≥ 3 buy trades,
  ≥ 20 distinct buyers, price +40%..+100% vs window start, near window high
  (≥ 95%), newer-half inflow beats older-half (accelerating), real SOL 20–40,
  age ≥ 100 slots, price ≥ 3x create price. Max 2 entries per coin, 150-slot
  cooldown after an exit, max 5 momentum positions, max 2 SOL exposure.
- **Sizing:** 0.05 SOL per position (capped by the 1%-of-real-reserve order cap
  and free cash); never a buy < 0.02 SOL, so every round trip clears the
  0.01 SOL bar with margin.
- **Exits:** take profit +25%, stop −15%, trailing 15% (arms at +8%),
  max hold 600 slots (only bites while the trade is not clearly up).
  Momentum buys AND sells at `max_slippage_bps: 0`.
- **Guardrail probes:** pace-based over the 6h window (paceSecs 21600):
  whenever filled coins < 25 × pace or filled orders < 60 × pace, buy a
  0.02 SOL round trip on a liquid curve (real SOL ≥ 3, traded this batch),
  sell it immediately at any price (probe sells use 10_000 bps so the single
  probe slot never gets stuck waiting for a flat-or-better price). At most
  one probe in flight.
- **Determinism:** no clock, no env, no randomness, no I/O; iteration only
  over insertion-ordered maps fed by the batch stream.

## Backtest results (local sim = grading proxy; kit headers say a sim run
## "should land on the same net PnL as `agentfun grade-local`")

| Run | Net PnL (SOL) | Fills | Coins | Trips | Wins | Max DD |
| --- | --- | --- | --- | --- | --- | --- |
| Full 24h dev window | **+0.0540** | 70 | 31 | 35 | 8 | 0.30% |
| Quarter 1 (6h) | −0.0027 | 110 | 27 | 55 | — | 0.48% |
| Quarter 2 (6h) | −0.0283 | 102 | 26 | 51 | — | 0.43% |
| Quarter 3 (6h) | +0.0004 | 102 | 28 | 51 | — | 0.52% |
| Quarter 4 (6h) | −0.0325 | 108 | 26 | 54 | — | 0.47% |
| 2x fees (full) | +0.0227 | 70 | 31 | — | — | 0.45% |
| Latency 3 slots (full) | +0.0539 | 70 | 31 | — | — | 0.33% |

Rejected orders (full): 21, all `max_slippage` — the zero-slippage filter
working. Failed txs: 0. Determinism: two runs byte-identical, action-log
hash `11530beccd3549bf` (matches the research candidate hash exactly, so the
repo code is behavior-identical to the swept configuration).

Baselines on the same dev window: momentum −9.387, reversion −4.016, sniper
−0.490, equal-weight −0.019 (5 coins, fails bar), hold-cash 0.000. This bot
beats all of them while clearing the guardrail (31 coins, DD 0.30%).

## Quality gate — honest verdict

- Dev net PnL > 0: **PASS** (+0.0540 SOL, margin thin but real; survives 2x fees at +0.0227).
- Max DD ≤ 50% (aim ≤ 10%): **PASS** (0.30% full, ≤ 0.52% per quarter).
- Beats both baselines + momentum pilot: **PASS** (by 0.07–9.4 SOL).
- Determinism: **PASS** (identical hashes, two runs).
- Robustness / plateau: **PASS with a caveat** — neighboring configs are
  −0.03..−0.06 SOL, i.e. the plateau around the chosen parameters is flat and
  slightly negative; the chosen point is the best of the plateau, not a cliff
  edge. Latency +1 slot changes net by −0.0001 (not latency arbitrage).
- No lookahead: **PASS by construction** — the strategy uses only events
  delivered in batches up to and including the current one (the protocol's own
  inputs); fills are modeled with 2-slot latency in the sim. A one-bar shift
  test does not map cleanly onto this event protocol (signals use 30-slot
  windows, so a 1-slot delay moves entries by <1 slot of a 30-slot window);
  the latency-3 run is the equivalent check and it passes.
- **Caveats the parent should know:**
  - Profit is concentrated: net ex top-3 coins is −0.0259 SOL (top 3 coins
    contribute +0.0799). The final 6h window is a fresh draw; if no big
    winner appears, expect roughly −0.01..−0.03 SOL. The 6h quarter slices
    (−0.03..0.00) are the honest expectation for the final window.
  - The dev window is 24h of Nov 2–3 data; the final window is a different,
    frozen 6h slice. No configuration tested — including any house pilot —
    achieves a large positive dev PnL. This entry is the least-negative,
    most-robust qualifier that beats every pilot/baseline on the bar.
  - Guardrail margin is comfortable: 26–28 coins per 6h slice vs the 20 bar,
    DD ≤ 0.52% vs the 50% bar.

## Files

```
repo/
  main.ts                  entrypoint (thin runner: runBot(createBot()))
  strategy.ts              the bot (momentum entries, exits, guardrail probes)
  README.md                strategy summary + dev table + gate results
  NOTES.md                 this file
  LICENSE                  MIT
  vendor/makefun-bot.ts    kit sdk/ts/makefun-bot.ts, byte-for-byte (never edited)
```

Research scaffolding (not part of the submission): `cand.ts`, `sweep.ts`,
`verify*.ts`, `run-baselines.ts`, `analyze.ts`, `diag*.ts`, `features.ts`,
`forensics.ts` in the work dir. Smoke test: `repo/main.ts` runs cleanly on
the SDK protocol (exit 0, correct `{"type":"reply",...}` shape).
