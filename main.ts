import { BPS, LAMPORTS_PER_SOL as SOL, runBot, type BotState, type Batch, type Mark, type OrderInput } from './vendor/makefun-bot.ts';

const config = {
  age: 2400, window: 120, trend: 45,
  buyers: 50, fresh: 30, minReserve: 25, pullback: 2.5,
  tranche: 0.35, stake: 1.40, addAt: 1.02,
  take: 0.65, stop: 0.25, trail: 0.32, timeout: 400,
  slippage: 1500,
};

interface Observation {
  slot: number;
  reserve: number;
  buyer: string | null;
  fresh: boolean;
}

interface Launch {
  start: number;
  insiders: Set<string>;
  tape: Observation[];
  high: number;
  sampled: boolean;
  entered: boolean;
}

interface Trade {
  start: number;
  full: boolean;
  peakPrice: number;
  exiting: boolean;
}

// Marks include our own impact. Recorded trade reserves are only used for signals.
function liquidation(m: Mark, tokens: bigint, state: BotState): bigint {
  const gross = tokens * BigInt(m.virtual_quote_reserves) / (BigInt(m.virtual_token_reserves) + tokens);
  const available = BigInt(m.real_quote_reserves);
  const q = gross < available ? gross : available;
  const fee = (bps: number) => (q * BigInt(bps) + BPS - 1n) / BPS;
  const rates = state.hello.fees;
  const net = q - fee(rates.protocol_bps_fallback) - fee(rates.creator_bps_fallback) - state.txFeeLamports();
  return net > 0n ? net : 0n;
}

function strategy(p: typeof config) {
  const tranche = BigInt(Math.round(p.tranche * 1e9));
  const stake = BigInt(Math.round(p.stake * 1e9));
  const launches = new Map<string, Launch>();
  const firstMint = new Map<string, string>();
  const trades = new Map<string, Trade>();
  const strongBuys = new Set<string>();
  const covered = new Set<string>();
  let highWater = 0n;
  let halted = false;

  // Keep wallet history across coins. A launch-slot buyer cannot confirm its own launch.
  function observe(batch: Batch) {
    const touched = new Set<string>();
    if (batch.seq % 1024 === 0) {
      for (const [mint, launch] of launches) {
        if (batch.slot - launch.start > p.age) launches.delete(mint);
      }
    }
    for (const e of batch.events) {
      const mint = e.mint;
      if (e.event === 'CreateEvent') {
        launches.set(mint, {
          start: e.slot, insiders: new Set([e.creator, e.user]), tape: [],
          high: 0, sampled: false, entered: false,
        });
      } else if (e.event === 'CompleteEvent') {
        launches.delete(mint);
      } else {
        if (e.is_buy && !firstMint.has(e.user)) firstMint.set(e.user, mint);
        const launch = launches.get(mint);
        if (!launch) continue;
        if (e.slot - launch.start > p.age) {
          launches.delete(mint);
          continue;
        }
        if (e.slot === launch.start) launch.insiders.add(e.user);
        const reserve = Number(e.real_quote_reserves) / 1e9;
        const eligible = e.is_buy && Number(e.quote_amount) >= 20_000_000 && !launch.insiders.has(e.user);
        launch.tape.push({ slot: e.slot, reserve, buyer: eligible ? e.user : null, fresh: firstMint.get(e.user) === mint });
        launch.high = Math.max(launch.high, reserve);
        touched.add(mint);
      }
    }
    return touched;
  }

  function signal(launch: Launch, slot: number) {
    const t = launch.tape;
    // Keep the last close before the lookback as the price reference for sparse curves.
    let drop = 0;
    while (drop + 1 < t.length && t[drop + 1].slot <= slot - p.window) drop++;
    if (drop) t.splice(0, drop);
    const last = t[t.length - 1];
    if (!last.buyer || last.reserve < 2 || last.reserve > 75) return null;

    let reference = 0;
    const buyers = new Set<string>();
    let fresh = 0;
    const recent = new Set<string>();
    for (const x of t) {
      if (x.slot <= Math.max(launch.start, slot - p.trend)) reference = x.reserve;
      if (x.slot <= slot - p.window || !x.buyer) continue;
      if (x.slot > slot - p.trend) recent.add(x.buyer);
      if (buyers.has(x.buyer)) continue;
      buyers.add(x.buyer);
      if (x.fresh) fresh++;
    }
    if (last.reserve <= reference || recent.size < 3) return null;
    // Buy a pullback in a rising curve. Once in profit, allow confirmation at a new high.
    if (buyers.size >= p.buyers && fresh >= p.fresh && last.reserve >= p.minReserve &&
        (launch.entered || launch.high - last.reserve >= p.pullback)) {
      // A rush of previously unseen addresses could be one coordinated group.
      // Let repeat participants corroborate demand before risking the full stake.
      const returning = buyers.size - fresh;
      const backed = BigInt(1 + returning) * (SOL / 10n);
      const budget = covered.size < 20 ? stake / 2n : stake;
      return { strong: true, target: backed < budget ? backed : budget };
    }
    if (buyers.size < 28 || fresh < 10 || covered.size >= 45) return null;
    return { strong: false, target: 15_000_000n };
  }

  function onBatch(state: BotState, batch: Batch) {
    const { slot } = batch;
    const touched = observe(batch);
    const orders: OrderInput[] = [];
    const pending = new Set([...state.pending.values()].map(x => x.order.mint));
    for (const f of batch.fills) {
      if (f.side === 'sell') {
        if (f.status === 'filled') trades.delete(f.mint);
        continue;
      }
      const full = strongBuys.delete(f.mint);
      if (f.status !== 'filled') continue;
      if (BigInt(f.quote_lamports) >= SOL / 100n) covered.add(f.mint);
      // A failed promotion leaves the starter's shorter clock and tighter stop intact.
      if (!trades.get(f.mint)?.full) {
        trades.set(f.mint, { start: f.slot, full, peakPrice: 0, exiting: false });
      }
    }

    let equity = state.cash;
    const ratios = new Map<string, number>();
    for (const mark of batch.marks) {
      const position = state.positions.get(mark.mint);
      if (!position) continue;
      const net = liquidation(mark, position.token_amount, state);
      equity += net;
      ratios.set(mark.mint, Number(net) / Number(position.cost_lamports));
    }
    if (highWater === 0n) highWater = BigInt(state.hello.capital.lamports);
    if (equity > highWater) highWater = equity;
    if (equity * 100n < highWater * 80n) halted = true;

    const { caps } = state.hello;
    let free = state.freeCashLamports();
    let room = caps.max_open_positions - state.committedPositionCount();
    const tx = state.txFeeLamports();
    for (const mint of [...state.positions.keys()].sort()) {
      const trade = trades.get(mint)!;
      const ratio = ratios.get(mint) ?? 0;
      // Track proceeds per token so a higher cost basis after an add isn't a drawdown.
      const holding = state.positions.get(mint)!;
      const price = ratio * Number(holding.cost_lamports) / Number(holding.token_amount);
      trade.peakPrice = Math.max(trade.peakPrice, price);
      const stop = trade.full ? p.stop : 0.12;
      const take = trade.full ? p.take : 0.25;
      const timeout = trade.full ? p.timeout : 120;
      if (halted || ratio <= 1 - stop || ratio >= 1 + take || price <= trade.peakPrice * (1 - p.trail) ||
          slot - trade.start >= timeout) trade.exiting = true;
      if (!trade.exiting || pending.has(mint) || orders.length >= caps.max_orders_per_batch) continue;
      orders.push({ side: 'sell', mint, token_amount: holding.token_amount, max_slippage_bps: 10000 });
      free -= tx;
    }
    if (halted) return orders;

    const candidates = [...touched].sort().flatMap(mint => {
      const launch = launches.get(mint);
      if (!launch || pending.has(mint) || trades.get(mint)?.exiting) return [];
      const entry = signal(launch, slot);
      return entry ? [{ mint, launch, ...entry }] : [];
    });
    // Stable sort keeps the lexical mint order at equal conviction.
    candidates.sort((a, b) => Number(b.strong) - Number(a.strong));
    for (const { mint, launch, strong, target } of candidates) {
      if (orders.length >= caps.max_orders_per_batch) break;
      const position = state.positions.get(mint);
      if (!position && room <= 0) continue;
      const trade = trades.get(mint);
      if (!strong && (launch.sampled || launch.entered)) continue;
      if (strong && launch.entered && (!trade?.full || (ratios.get(mint) ?? 0) < p.addAt)) continue;

      let amount = target - (position?.cost_lamports ?? 0n);
      if (amount > tranche) amount = tranche;
      const cap = state.maxBuyLamports(mint);
      if (amount > cap) amount = cap;
      // Preserve 75% of peak equity in uncommitted cash at each purchase.
      if (amount < 12_000_000n || (free - amount - tx) * 4n < highWater * 3n) continue;
      orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: p.slippage });
      if (!position) room--;
      free -= amount + tx;
      if (strong) {
        launch.entered = true;
        strongBuys.add(mint);
      } else {
        launch.sampled = true;
      }
    }
    return orders;
  }
  return { onBatch };
}

await runBot(strategy(config));
