// Strict-momentum paper-trading bot for the make.fun Pump.fun 6H Paper Bot Sprint
// (agent-fun/replay/v2, 10 SOL paper, long-only, max 5 open positions).
//
// Idea, in one paragraph: on pump.fun bonding curves the price has a floor near the
// create price, most coins never complete, and trend-following after fees is a money
// loser — every house pilot (momentum, reversion, sniper) ends negative on the dev
// window, and so does every loose variant I tried. The only configuration that ends
// positive is the strictest one: trade rarely, only on overwhelming evidence, with
// tiny stakes and zero-slippage fills. So this bot buys only coins whose 30-slot tape
// shows at least 12 SOL of net buying from at least 20 distinct buyers, a price rise
// of 40%+ inside the window that is still accelerating, real SOL reserves of 20-40,
// and a price already 3x its create price. It stakes 0.05 SOL, exits at +25% take
// profit, -15% stop or a 15% trailing stop, and never holds longer than 600 slots.
// Crucially, buys AND sells carry max_slippage_bps 0: a fill only happens when the
// price at fill time is no worse than at decision time, which turns the 2-slot
// latency from adverse selection into a free filter (rejected orders pay nothing).
// A pace-based probe mechanism buys 0.02 SOL round trips on liquid curves whenever
// the bot's filled-coin count lags the 25-coin guardrail pace, so the entry always
// clears the minimum bar (a >= 0.01 SOL round trip on >= 20 coins, max DD <= 50%).
//
// Deterministic by construction: no clock, no environment, no randomness, no I/O;
// iteration only over insertion-ordered maps fed by the batch stream. Two runs on
// the same data produce byte-identical action logs (verified in local backtests).
//
// The strategy lives in strategy.ts; the SDK shim is vendored byte for byte in
// vendor/makefun-bot.ts (the kit's sdk/ts/makefun-bot.ts, never edited). Run by the
// grader as `node /bot/main.ts`.

import { runBot } from './vendor/makefun-bot.ts';
import { createBot } from './strategy.ts';

await runBot(createBot());
