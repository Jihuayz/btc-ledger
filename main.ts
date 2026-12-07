// BTC Ledger bot: slow trend-following with a drawdown brake.
//
// Strategy (see STRATEGY.md for the full reasoning):
//   - Per asset (ETH, SOL, RAY, each quoted in BTC), follow the EMA(12) vs EMA(48)
//     cross on 15-minute closes. Buy 25% of total holdings when the fast EMA is
//     more than 0.2% above the slow EMA; sell the whole position when the fast EMA
//     crosses back below the slow EMA (same 0.2% band), or when the close falls
//     3% below the peak since entry (trailing stop).
//   - Drawdown brake: the bot tracks its own equity (BTC balance + positions at
//     latest closes, exactly as the replay defines it). If equity falls more than
//     2% below its running peak it exits every position and stops buying until
//     equity recovers to within 1% of the peak. The score is final BTC times
//     (1 - worst drawdown), so a 2% drawdown costs as much as 2% of final BTC;
//     the brake caps the damage a crash can do while the trend signal is slow.
//   - No new buys in the last 8 steps: a position opened that late cannot outrun
//     the 0.6% round-trip fee before the forced closing sale.
//   - At most 9-11 filled trades in the whole practice window: fees are 0.3% a
//     side, so churn is the enemy (the 1-candle momentum baseline makes 440
//     trades and scores 0.62).
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   - In: {"asset":"ETH","t":<close, ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//     Prices are decimal integer strings in pBTC (10^-12 BTC) per whole unit.
//     One line per asset per 15-minute step, in the order ETH, SOL, RAY.
//   - Out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//     (N a whole number 20 to 100). Any other answer counts as a hold.
//   - Read lines until end of input, then exit.
//
// Bookkeeping (mirrors the replay exactly, so the bot's decisions use the same
// numbers the grader does):
//   - An order decided on a line fills at the open of that asset's next candle.
//     When the asset's next line closes exactly 15 minutes later, the order
//     filled; when it is later, the asset had no candle at the next step and the
//     order was rejected. A buy's spend leaves the BTC balance at the fill, a
//     sell's proceeds arrive at the fill, both after the 0.3% fee.
//   - Total holdings E = BTC balance + every position at its latest close.
//     A buy of 25% spends floor(E * 25 / 100); a sell of 100% sells the whole
//     position. All amounts are BigInt; floats are used only for EMA ratios,
//     never for money.
//
// Fully deterministic: no randomness, no clock, no I/O besides stdin/stdout,
// no network, no file reads. The same candles always give the same answers.
//
// Laid out like an entrant's repository: the grader runs `node /bot/main.ts`
// with this directory mounted at /bot. One file, no import, erasable TypeScript
// (node 22 runs it as it is). Lines are split on "\n" alone; every line read is
// answered, an empty one or one it cannot read with a hold.

const STEP_MS = 15 * 60_000;
const TOTAL_STEPS = 288; // the published window length (Dec 11 12:15Z - Dec 14 12:00Z)
const PBTC = 10n ** 12n;
const START_PBTC = PBTC;

// Strategy parameters (chosen on the practice window, checked for robustness
// on time-reversed, sign-flipped, halved and shuffled copies of it — see
// STRATEGY.md; no parameter was picked for a single lucky trade).
const EMA_FAST = 12; // candles (3h)
const EMA_SLOW = 48; // candles (12h)
const GAP = 0.002; // 0.2% EMA separation band, both ways
const BUY_PCT = 25; // % of total holdings per entry (max 75% invested)
const TRAIL_STOP = 0.03; // sell when close falls 3% below the peak since entry
const COOLDOWN = 4; // candles to wait after an exit before re-entering
const DD_BRAKE = 2n; // pause + exit all when equity is >2% below its peak
const DD_RESUME = 1n; // resume buying once equity is back within 1% of peak
const NO_BUY_LAST = 8; // no new buys in the last 8 steps

const HOLD = '{"action":"hold"}\n';
const afterFee = (x: bigint): bigint => (x * 9970n) / 10000n;

/** One asset's view: EMA state, whether it holds some, its peak since entry, cooldown, pending order. */
interface AssetView {
  closes: number;
  emaF: number | null;
  emaS: number | null;
  held: boolean;
  peak: number; // close price (BTC per unit) at its best since entry, 0 when flat
  cool: number;
  pending: { side: 'buy' | 'sell'; amount: bigint; t: number } | null;
}

const views = new Map<string, AssetView>();
let btc = START_PBTC;
const qty = new Map<string, bigint>();
const latest = new Map<string, bigint>();
let peakEq = START_PBTC;
let paused = false;
let lastT: number | null = null;
let stepIdx = -1;

function view(asset: string): AssetView {
  let v = views.get(asset);
  if (v === undefined) {
    v = { closes: 0, emaF: null, emaS: null, held: false, peak: 0, cool: 0, pending: null };
    views.set(asset, v);
    qty.set(asset, 0n);
  }
  return v;
}

/** Total holdings E: BTC balance plus every position at its latest close, no fee. */
function equity(): bigint {
  let e = btc;
  for (const [a, q] of qty) {
    if (q > 0n) e += (q * latest.get(a)!) / PBTC;
  }
  return e;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tN = t as number;
  if (lastT === null || tN !== lastT) {
    stepIdx += 1;
    lastT = tN;
  }
  const v = view(asset as string);
  const o = BigInt(open);
  const k = BigInt(close);
  const price = Number(k) / 1e12; // BTC per unit, for EMA ratios only

  // A zero open or close is not a market price — it is a hole in the recording.
  // Answering hold keeps the lockstep, and it keeps a zero open out of the fill
  // maths below, where it would divide by zero and kill the run.
  if (o === 0n || k === 0n) return HOLD;

  // The order decided on this asset's previous line: it filled at this candle's
  // open when this is the very next step; otherwise it was rejected (no candle).
  if (v.pending !== null) {
    const p = v.pending;
    v.pending = null;
    if (tN === p.t + STEP_MS) {
      if (p.side === 'buy') {
        const q = (afterFee(p.amount) * PBTC) / o;
        if (q > 0n) {
          btc -= p.amount;
          qty.set(asset as string, qty.get(asset as string)! + q);
          v.held = true;
          v.peak = Number(o) / 1e12;
        }
      } else {
        const gross = (p.amount * o) / PBTC;
        btc += afterFee(gross);
        qty.set(asset as string, qty.get(asset as string)! - p.amount);
        v.held = false;
        v.peak = 0;
      }
    }
    // else: rejected, nothing changed.
  }

  latest.set(asset as string, k);
  v.closes += 1;
  const aF = 2 / (EMA_FAST + 1);
  const aS = 2 / (EMA_SLOW + 1);
  v.emaF = v.emaF === null ? price : aF * price + (1 - aF) * v.emaF;
  v.emaS = v.emaS === null ? price : aS * price + (1 - aS) * v.emaS;
  if (v.cool > 0) v.cool -= 1;
  if (v.held && price > v.peak) v.peak = price;

  // Drawdown brake, on exact integers: pause when equity is >2% below its peak,
  // resume when it is back within 1%.
  const eq = equity();
  if (eq > peakEq) peakEq = eq;
  if ((peakEq - eq) * 100n > peakEq * DD_BRAKE) paused = true;
  else if (paused && (peakEq - eq) * 100n < peakEq * DD_RESUME) paused = false;

  // Exit: EMA cross down, trailing stop, or the drawdown brake.
  if (v.held && v.pending === null) {
    const crossDown = v.emaF! < v.emaS! * (1 - GAP);
    const stopped = v.peak > 0 && price < v.peak * (1 - TRAIL_STOP);
    if (crossDown || stopped || paused) {
      v.pending = { side: 'sell', amount: qty.get(asset as string)!, t: tN };
      v.cool = COOLDOWN;
      return '{"action":"sell","pct":100}\n';
    }
  }

  // Entry: fast EMA clearly above slow EMA, warmed up, not paused, not in the
  // last NO_BUY_LAST steps, and affordable in BTC after pending buys.
  if (
    !v.held &&
    v.pending === null &&
    v.cool === 0 &&
    !paused &&
    v.closes > EMA_SLOW + 2 &&
    stepIdx < TOTAL_STEPS - NO_BUY_LAST &&
    v.emaF! > v.emaS! * (1 + GAP)
  ) {
    const want = (eq * BigInt(BUY_PCT)) / 100n;
    let waiting = 0n;
    for (const other of views.values()) {
      if (other.pending !== null && other.pending.side === 'buy') waiting += other.pending.amount;
    }
    if (want <= btc - waiting) {
      v.pending = { side: 'buy', amount: want, t: tN };
      return `{"action":"buy","pct":${BUY_PCT}}\n`;
    }
  }
  return HOLD;
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(decide(line))) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
