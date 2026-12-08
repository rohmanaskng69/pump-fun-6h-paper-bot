// Strict-momentum strategy for the Pump.fun 6H Paper Bot Sprint.
//
// The bot is a factory: createBot() returns the { onBatch } object that the SDK's
// runBot() drives. Everything here is deterministic: no clock, no environment, no
// randomness, no I/O; iteration only over insertion-ordered maps fed by the batch
// stream, so two runs on the same data produce byte-identical action logs.
//
// Strategy (see main.ts header for the full reasoning): trade rarely, only on
// overwhelming 30-slot momentum evidence (net inflow >= 12 SOL from >= 20 distinct
// buyers, +40..100% rise, still accelerating, real reserves 20-40 SOL, price >= 3x
// create), stake 0.05 SOL, exit at +25% take profit / -15% stop / 15% trailing
// stop / 600-slot time limit, and buy AND sell with max_slippage_bps 0 so a fill
// only happens when the price did not move against us during the 2-slot latency.
// A pace-based probe mechanism buys 0.02 SOL round trips on liquid curves whenever
// the bot's filled-coin count lags the 25-coin guardrail pace, keeping the entry
// above the minimum bar (>= 0.01 SOL round trip on >= 20 coins, max DD <= 50%).

import type { Batch, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125; // protocol 95 bps + creator 30 bps, charged on every fill

// --- entry filter: the strict momentum signal (30-slot window) ---
const WINDOW = 30; // slots of tape per signal
const MIN_NET_SOL = 12; // net SOL bought minus sold over the window
const MIN_BUYS = 3; // buy trades in the window
const MIN_BUYERS = 20; // distinct buying wallets in the window
const MIN_UP = 0.4; // price now vs window start, at least +40%
const MAX_UP = 1.0; // ...and at most +100% (skip vertical blow-offs)
const ACCEL = 1; // newer-half net inflow must beat the older half's
const NEAR_HIGH = 0.95; // price now at least 95% of the window high
const MIN_RQ_SOL = 20; // real SOL reserves at entry
const MAX_RQ_SOL = 40;
const MIN_AGE = 100; // slots since CreateEvent
const MIN_UP_FROM_CREATE = 3; // price now at least 3x the create price

// --- sizing and exits ---
const STAKE_SOL = 0.05; // SOL per position
const MIN_BUY_SOL = 0.02; // never send a buy smaller than this (round trips must clear 0.01 SOL)
const TAKE_PROFIT = 0.25;
const TRAIL = 0.15; // trailing stop from the best close value
const TRAIL_ARM = 0.08; // ...arms once value is 8% over cost
const STOP_LOSS = 0.15;
const MAX_HOLD = 600; // slots; the time limit only bites while the trade is not clearly up
const MAX_ENTRIES = 2; // most entries per curve over the run
const COOLDOWN = 150; // slots to wait after an exit before the same curve may be bought again
const MAX_MAIN = 5; // most momentum positions open at once
const MAX_EXPOSURE_SOL = 2; // most SOL at cost across all positions at once
const SLIPPAGE_BPS = 0; // buys AND sells: fill only when the price did not move against us

// --- guardrail probes: keep the run above the minimum bar ---
const TARGET_COINS = 25; // filled coins to reach by the end of the window
const TARGET_FILLS = 60; // filled orders to reach by the end of the window
const PACE_SECS = 21600; // 6h: the whole final window, so probes spread across it
const PROBE_SOL = 0.02; // probe round trips (buy 0.02 SOL, sell it all as soon as it lands)
const MAX_PROBES = 1; // at most one probe round trip in flight

interface Trade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Tape {
  created: number | null;
  createPrice: number;
  trades: Trade[];
  entries: number;
  lastExit: number;
}

interface Held {
  opened: number;
  peakValue: number;
  invested: number;
  exiting: boolean;
  filled: boolean;
}

export function createBot() {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Probe round trips in flight, by mint: false while buying, true once selling. */
  const probes = new Map<Pubkey, boolean>();
  /** The bot's own filled orders and the coins they were on (harness closes excluded). */
  let myFills = 0;
  const myCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  const keep = WINDOW + 5;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: null, createPrice: 0, trades: [], entries: 0, lastExit: -1e12 };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Net recorded SOL (buys minus sells) over the last `w` slots. */
  const flow = (t: Tape, now: number, w: number): number => {
    let net = 0;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - w) break;
      net += tr.buy ? tr.sol : -tr.sol;
    }
    return net;
  };

  /** The strict momentum signal on a curve's tape at slot `now`. */
  const entrySignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (rqSol < MIN_RQ_SOL || rqSol > MAX_RQ_SOL) return false;
    if (t.created === null || now - t.created < MIN_AGE) return false;
    if (t.createPrice > 0) {
      const cur = t.trades.length > 0 ? t.trades[t.trades.length - 1]!.price : 0;
      if (cur > 0 && cur < t.createPrice * MIN_UP_FROM_CREATE) return false;
    }
    const from = now - WINDOW;
    const mid = now - WINDOW / 2;
    let buySol = 0;
    let sellSol = 0;
    let buys = 0;
    let netOld = 0;
    let netNew = 0;
    let startPrice = -1;
    let high = 0;
    let last = 0;
    const byUser = new Map<string, number>();
    for (const tr of t.trades) {
      if (tr.slot <= from) {
        startPrice = tr.price;
        continue;
      }
      if (startPrice < 0) startPrice = tr.price;
      const signed = tr.buy ? tr.sol : -tr.sol;
      if (tr.slot <= mid) netOld += signed;
      else netNew += signed;
      if (tr.buy) {
        buySol += tr.sol;
        buys++;
        byUser.set(tr.user, (byUser.get(tr.user) ?? 0) + tr.sol);
      } else sellSol += tr.sol;
      if (tr.price > high) high = tr.price;
      last = tr.price;
    }
    if (buys < MIN_BUYS || byUser.size < MIN_BUYERS) return false;
    if (buySol - sellSol < MIN_NET_SOL) return false;
    if (startPrice <= 0) return false;
    const up = last / startPrice - 1;
    if (up < MIN_UP || up > MAX_UP) return false;
    if (last < high * NEAR_HIGH) return false;
    if (netNew <= 0 || netNew < ACCEL * netOld) return false;
    return true;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const traded = new Set<Pubkey>();
      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) {
          myFills++;
          myCoins.add(f.mint);
        }
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          const t = tapeOf(e.mint);
          t.created = e.slot;
          t.createPrice = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          t.trades.push({
            slot: e.slot,
            buy: e.is_buy,
            sol: Number(e.sol_amount) / LAMPORTS,
            user: e.user,
            price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves),
          });
          traded.add(e.mint);
        }
      }
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keep) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }
      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;

      // Liquidation value of a position now (SOL, curve and tx fees deducted).
      const positionValue = (mint: Pubkey): { value: number; cost: number } | null => {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined || curve === undefined || curve.complete) return null;
        const mk = marks.get(mint);
        const vq = mk ? Number(mk.virtual_quote_reserves) : Number(curve.virtual_quote_reserves);
        const vt = mk ? Number(mk.virtual_token_reserves) : Number(curve.virtual_token_reserves);
        const tokens = Number(pos.token_amount);
        const value = ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - CURVE_FEE) - tx;
        return { value, cost: Number(pos.cost_lamports) / LAMPORTS };
      };

      // Exits first: take profit, stop loss, trailing stop, or time limit.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            const t = tapeOf(mint);
            if (h.filled) t.lastExit = now;
            else t.entries--;
          }
          continue;
        }
        h.filled = true;
        const pv = positionValue(mint);
        if (pv === null) continue;
        const { value, cost } = pv;
        if (value > h.peakValue) h.peakValue = value;
        let exit = h.exiting;
        if (!exit && value >= cost * (1 + TAKE_PROFIT)) exit = true;
        if (!exit && value < cost * (1 - STOP_LOSS)) exit = true;
        if (!exit && h.peakValue >= cost * (1 + TRAIL_ARM) && value < h.peakValue * (1 - TRAIL)) exit = true;
        if (!exit && now - h.opened > MAX_HOLD && value < cost * (1 + 0.05)) exit = true;
        if (!exit) continue;
        h.exiting = true;
        let sellPending = false;
        for (const po of state.pending.values()) if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
        if (sellPending) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: SLIPPAGE_BPS });
      }

      // Probe sells: sell the whole probe as soon as its buy has landed. Unlike
      // momentum sells, probes fill at ANY price (10_000 bps): the probe's job is
      // the coin-count guardrail, not profit, and an immediate fill frees the
      // single probe slot for the next round trip instead of leaving it stuck
      // waiting for a flat-or-better price. This matches the verified research
      // configuration (probe sells at 10_000 bps, momentum sells at 0 bps).
      for (const [mint, selling] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        if (!selling) probes.set(mint, true);
      }

      // Entries.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let mainLeft = MAX_MAIN - held.size;
      let exposure = 0;
      for (const [mint, h] of held) exposure += Math.max(h.invested, Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS);
      for (const mint of traded) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint) || probes.has(mint) || held.has(mint)) continue;
        if (slotsLeft <= 0 || mainLeft <= 0) continue;
        const t = tapes.get(mint)!;
        if (t.entries >= MAX_ENTRIES || now - t.lastExit < COOLDOWN) continue;
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        if (!entrySignal(t, now, rqSol)) continue;
        const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
        let amount = Math.min(capSol, STAKE_SOL, MAX_EXPOSURE_SOL - exposure);
        if (amount > free - tx) amount = free - tx;
        if (amount < MIN_BUY_SOL) continue;
        orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(amount * LAMPORTS)), max_slippage_bps: SLIPPAGE_BPS });
        free -= amount + tx;
        exposure += amount;
        held.set(mint, { opened: now, peakValue: 0, invested: amount, exiting: false, filled: false });
        t.entries++;
        slotsLeft--;
        mainLeft--;
      }

      // Guardrail pacing: open a probe when the bot's fills or coins lag the pace.
      if (probes.size < MAX_PROBES && slotsLeft > 0 && firstTime !== null && lastTime !== null) {
        const pace = Math.min(1, (lastTime - firstTime) / PACE_SECS);
        const needCoins = myCoins.size < Math.ceil(TARGET_COINS * pace);
        const needFills = myFills < Math.ceil(TARGET_FILLS * pace);
        if (needCoins || needFills) {
          const minRq = (PROBE_SOL * 10_000) / state.hello.caps.max_order_bps_of_real_reserve;
          for (const mint of traded) {
            if (orders.length >= cap || probes.size >= MAX_PROBES) break;
            if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            if (needCoins && !needFills && myCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS < minRq * 1.5) continue;
            if (free < PROBE_SOL + 2 * tx) break;
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(PROBE_SOL * LAMPORTS)), max_slippage_bps: SLIPPAGE_BPS });
            probes.set(mint, false);
            free -= PROBE_SOL + tx;
          }
        }
      }
      return orders;
    },
  };
}
