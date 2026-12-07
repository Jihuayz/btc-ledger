# STRATEGY.md — BTC Ledger bot

## The game in one paragraph

Start with 1 BTC of paper money. Every 15 minutes, for each of ETH, SOL and
RAY (quoted in BTC), answer `hold`, `buy N%` or `sell N%` of total holdings
(N = 20–100). Every trade pays 0.3% and fills at the next candle's open.
Score = final BTC × (1 − worst drawdown), computed from exact integers.
So a 2% drawdown costs exactly as much as 2% of final BTC — protecting the
peak matters as much as growing the final balance. A bot that never trades
scores exactly 1.0 but ranks below every bot that trades and wins nothing.

## What the practice window teaches (and what it does not)

The practice window (Dec 1–4, 288 steps) is flat for ~2.5 days, then rallies
~+7–10% in the last ~12 hours (ETH +9.5%, SOL +7.1%, RAY +9.9% overall).
Three lessons, all checked against the kit's replay engine, not assumed:

1. **Churn is the killer.** The 1-candle momentum baseline trades 440 times
   and scores **0.621** (final 0.788 BTC) — the 0.3% fee per side eats it
   alive. Any strategy that trades on every candle loses. This bot makes
   11 filled trades in the whole practice window.
2. **Buy-and-hold wins this window but is fragile.** Buying 33% of each asset
   at step 0 and never selling scores 1.054 — but on a time-reversed copy of
   the same window it scores 0.826, and on a sign-flipped copy 0.823. The
   final window is recorded after entries close and is unseen; a strategy
   that is long from step 0 bets the whole prize on the final window also
   rallying. This bot does not make that bet.
3. **Trends persist for hours, not minutes.** Per-candle volatility is
   ~0.3–0.46%, but the rally lasts ~48 candles. A 12-candle (3h) fast EMA
   against a 48-candle (12h) slow EMA is slow enough to ignore candle noise
   and fast enough to catch a multi-hour trend and to exit a reversal before
   it becomes a deep drawdown.

## The rules

Per asset, independently, on each 15-minute close:

- **Enter (buy 25% of total holdings)** when the fast EMA is more than 0.2%
  above the slow EMA (`EMA12 > EMA48 × 1.002`), after a 50-candle warm-up,
  provided the bot is not in a drawdown pause, the asset is not already held,
  no order for it is pending, its post-exit cooldown (4 candles) has passed,
  we are not in the last 8 steps, and the spend is affordable in BTC after
  pending buys. At most 75% of holdings is ever invested (25% × 3 assets);
  25% stays in BTC as a reserve.
- **Exit (sell 100%)** when any of these fires:
  - the fast EMA crosses back below the slow EMA (`EMA12 < EMA48 × 0.998`);
  - the close falls 3% below the highest close since entry (trailing stop);
  - the drawdown brake fires (below).
- **Drawdown brake.** The bot tracks its own equity exactly as the replay
  defines it (BTC balance + positions at latest closes) and its running peak.
  If equity falls more than **2%** below the peak, it sells every position
  and stops buying until equity recovers to within 1% of the peak. This is
  the score-aware part: a crash that the slow EMA exit would ride down for
  hours is cut at ~2% instead.
- **No new buys in the last 8 steps** (2 hours). A position opened there
  cannot outrun the 0.6% round-trip fee before the forced closing sale.
- **Cooldown:** 4 candles after an exit before the same asset can be
  re-entered, so a whipsaw exit does not immediately re-buy the same move.

## Bookkeeping

The bot mirrors the replay's ledger in BigInt: it knows when an order fills
(the asset's next line closes exactly 15 minutes after the order's line),
applies the 0.3% fee at the fill, and values positions at latest closes.
Floats are used only for EMA ratios, never for money. No randomness, no
clock, no network, no file reads — the same candles always produce the same
decisions (verified: two runs over the practice window are byte-identical).

## How the parameters were chosen (anti-overfitting)

Parameters were swept on the practice window **and** on four transformed
copies of it — time-reversed, sign-flipped (rally becomes crash), returns
halved, and returns shuffled (two seeds), plus two rotations that move the
rally to the start/middle of the window. The chosen set was picked for a
good practice score **with** the best worst-case across the transforms, not
for the highest practice score alone:

| variant | practice | worst transform | mean over 8 windows |
|---|---|---|---|
| hold (never trades) | 1.000 | 1.000 | 1.000 |
| 1-candle momentum baseline | 0.621 | — | — |
| buy & hold everything, step 0 | 1.054 | 0.823 | 0.952 |
| **this bot (EMA 12/48, 25%, brake 2%, stop 3%)** | **1.024** | **0.956** | **0.996** |
| same, buy 33% | 1.031 | 0.923 | 0.993 |
| same, buy 20% | 1.018 | 0.953 | 0.996 |
| same, no drawdown brake | 1.022 | 0.944 | 0.998 |
| same, exit on close < EMA12 ("fast") | 0.938 | 0.933 | 0.944 |

Deliberately rejected: faster exits (they whipsaw — 32 trades, 0.938),
bigger size (33% buys a little more practice score but loses much more in a
crash), a tighter 1.5% brake (it fires inside normal rally pullbacks and
scores 0.971 on practice), and Donchian-breakout entries (they enter the
rally too late and score 0.98–1.02).

Practice-window result of the submitted bot: **score 1.0236, final 1.0427
BTC, worst drawdown 1.83%, 11 filled trades** (grade-local, kit's own
grader; the momentum baseline scores 0.621 on the same window).

## Failure modes, honestly

- If the final window trends down from the start, the bot mostly sits in BTC
  and scores just under 1.0 (a few small losing probe trades). That is the
  intended behaviour: in a downtrend, not losing is winning.
- If the final window is choppy with no sustained trend, the EMA band and
  the cooldown keep it near 1.0, minus a few fees.
- If the final window rallies late (like practice), the bot is invested for
  most of it and scores ~1.02–1.05.
- The main risk is a fast crash inside one 15-minute candle set: the brake
  caps it at ~2% of equity, but a gap down larger than that between closes
  cannot be avoided by any close-based rule.
