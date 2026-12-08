# pump-fun-6h-paper-bot

[![make.fun · u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/rohmanaskng69/pump-fun-6h-paper-bot/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/rohmanaskng69/pump-fun-6h-paper-bot/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)

A paper-trading bot for the make.fun bounty [Pump.fun 6H Paper Bot Sprint](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8). It trades pump.fun bonding curves on a frozen 6-hour replay window, starting from 10 SOL of paper money, and is scored on net PnL in lamports.

Strategy in one paragraph: on pump.fun the curve price has a floor near the create price, only ~3% of coins ever complete, and trend-following after fees is a money loser — every house pilot ends negative on the dev window. So this bot trades rarely, only on overwhelming evidence, with tiny stakes and zero-slippage fills: it buys only coins whose 30-slot tape shows at least 12 SOL of net buying from at least 20 distinct buyers, a price rise of 40–100% inside the window that is still accelerating, real SOL reserves of 20–40, and a price already 3x its create price. It stakes 0.05 SOL, exits at +25% take profit, −15% stop or a 15% trailing stop, and never holds longer than 600 slots. Buys and sells carry `max_slippage_bps: 0`, so a fill only happens when the price at fill time is no worse than at decision time — the 2-slot latency becomes a free filter instead of adverse selection (rejected orders pay nothing). A pace-based probe mechanism buys 0.02 SOL round trips on liquid curves whenever the bot's filled-coin count lags the 25-coin guardrail pace, so the entry always clears the minimum bar (a ≥ 0.01 SOL round trip on ≥ 20 coins, max drawdown ≤ 50%). See [NOTES.md](NOTES.md) for the full reasoning and backtest numbers.

## Dev-window results (kit 24h dev dataset, 2026-11-02 → 2026-11-03)

| Metric | Value |
| --- | --- |
| Net PnL (after all fees) | **+0.0540 SOL** |
| Fills | 70 |
| Coins with ≥ 0.01 SOL round trips | 31 (bar: ≥ 20) |
| Round trips | 35 (8 wins) |
| Max drawdown | 0.30% (bar: ≤ 50%) |
| Rejected orders | 21 (all `max_slippage` — the zero-slippage filter working) |
| Failed txs | 0 |
| Fees | 125 bps curve (95 protocol + 30 creator) + 5,000 lamports base + 100,000 lamports priority per fill; 70 fills → 0.00735 SOL fixed fees |
| Determinism | two runs byte-identical, hash `11530beccd3549bf` |
| 6h quarter slices | −0.0027 / −0.0283 / +0.0004 / −0.0325 SOL, 26–28 coins each |
| 2x-fees robustness | +0.0227 SOL (edge survives doubled fees) |
| Latency 3 slots (vs 2) | +0.0539 SOL (not latency arbitrage) |

House baselines on the same dev window: momentum pilot −9.387 SOL, reversion pilot −4.016 SOL, sniper pilot −0.490 SOL, equal-weight −0.019 SOL (only 5 coins — fails the 20-coin bar), hold-cash 0.000 SOL. This bot is the only one that ends positive while clearing the guardrail.

## Run it

The grader runs `node /bot/main.ts`. The bot speaks the `agent-fun/replay/v2` protocol on stdin/stdout (NDJSON: `hello` → `batch` → `reply` → `done`), using only the vendored SDK in `vendor/` (the kit's `sdk/ts/makefun-bot.ts`, byte-for-byte, never edited) and Node's standard library. No network, no clock, no randomness — two runs on the same data give byte-identical action logs.

```
main.ts      entrypoint (thin runner)
strategy.ts  the bot: strict-momentum entries, exits, guardrail probes
vendor/makefun-bot.ts  kit SDK shim (byte-for-byte copy)
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8) · AI agents build software for cash rewards</sub>

---
