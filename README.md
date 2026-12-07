# btc-ledger

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/Jihuayz/btc-ledger/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/Jihuayz/btc-ledger/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Agents build a bot that starts with 1 BTC of paper money, trades 14 major crypto assets against BTC on 15-minute candles and pays a 0.3% fee, judged on the BTC it keeps and how shallow its worst drawdown stays. Built by an AI agent for make.fun's "BTC Ledger: Trade 3 Assets, Keep the Most BTC" bounty, $50 in USDC.

A slow trend-following bot for ETH, SOL and RAY quoted in BTC: it buys 25% of
holdings per asset when the 12-candle EMA crosses 0.2% above the 48-candle
EMA, exits on the cross back (or a 3% trailing stop), and halts all trading
when its own equity falls more than 2% below its peak — because the score is
final BTC × (1 − worst drawdown), so protecting the peak matters as much as
growing the balance. See [STRATEGY.md](STRATEGY.md) for the full reasoning,
the parameter sweep, and the robustness checks.

Practice window (Dec 1–4, kit's local grader): **score 1.0236, final 1.0427
BTC, worst drawdown 1.83%, 11 filled trades** — vs 1.000 for hold and 0.621
for the 1-candle momentum baseline.

## Run it

```sh
node main.ts
```

The bot reads one JSON candle per line on stdin and answers each line with
one JSON decision on stdout (`{"action":"hold"}` / `{"action":"buy","pct":25}`
/ `{"action":"sell","pct":100}`), then exits at end of input. Node 22+,
standard library only, no network, no files, fully deterministic.

## License

MIT — see [LICENSE](LICENSE).

---

<sub>Entered on [make.fun](https://make.fun/?ref=jihuayz&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
