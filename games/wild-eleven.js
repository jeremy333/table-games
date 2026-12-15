// Wild Eleven — 2 to 7 players, 11 rounds, five suits, a wild card that changes
// every round. Round 1 deals 3 cards and 3s are wild; round 11 deals 13 cards and
// Kings are wild. Jokers are always wild. Make books (3+ of a rank) and runs
// (3+ in a row, same suit). Go out when every card but your discard fits; the
// others get one last turn. Leftover cards count against you. Lowest total wins.
//
// The deck: two copies of 3 through King in five suits (110 cards) plus 6 Jokers.

const SUITS = ['X', 'H', 'C', 'S', 'D']; // stars, hearts, clubs, spades, diamonds
const SUIT_SYMBOL = { X: '★', H: '♥', C: '♣', S: '♠', D: '♦' };
const SUIT_NAME = { X: 'stars', H: 'hearts', C: 'clubs', S: 'spades', D: 'diamonds' };
const RANKS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
const RANK_TEXT = { 11: 'J', 12: 'Q', 13: 'K' };
const ROUNDS = 11;

const isJoker = (c) => c.startsWith('JK');
const suitOf = (c) => c[0];
const rankOf = (c) => Number(c.slice(1).split('.')[0]);
const rankText = (r) => RANK_TEXT[r] || String(r);
const label = (c) => (isJoker(c) ? 'Joker' : `${rankText(rankOf(c))}${SUIT_SYMBOL[suitOf(c)]}`);
const wildRankFor = (round) => round + 3;
const isWild = (c, wild) => isJoker(c) || rankOf(c) === wild;
const points = (c, wild) => (isJoker(c) ? 50 : rankOf(c) === wild ? 20 : rankOf(c));

function randomInt(n) {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
  return buf[0] % n;
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function makeDeck() {
  const d = [];
  for (const s of SUITS) for (const r of RANKS) for (const copy of [1, 2]) d.push(`${s}${r}.${copy}`);
  for (let k = 1; k <= 6; k++) d.push(`JK.${k}`);
  return shuffle(d);
}

// ---------- best layout ----------
// Splits a hand into books and runs leaving the fewest points. Every book or run
// needs at least one natural (non-wild) card; spare wilds can join any of them.
// Returns { cost, groups: [[cards]], left: [cards] }.
export function bestLayout(hand, wild) {
  const nat = hand.filter((c) => !isWild(c, wild));
  const jokers = hand.filter(isJoker);
  const rankWilds = hand.filter((c) => !isJoker(c) && rankOf(c) === wild);
  const key = (c) => SUITS.indexOf(suitOf(c)) * 11 + (rankOf(c) - 3);
  const counts = Array(55).fill(0);
  nat.forEach((c) => { counts[key(c)]++; });
  const totalWild = jokers.length + rankWilds.length;
  const valueOfKey = (k) => (k % 11) + 3;
  // Leftover wilds cost least if the 20-point ones are the ones left.
  const wildCost = (n) => 20 * Math.min(n, rankWilds.length) + 50 * Math.max(0, n - rankWilds.length);
  const memo = new Map();

  function search(w, any) {
    const id = counts.join(',') + '|' + w + '|' + (any ? 1 : 0);
    if (memo.has(id)) return memo.get(id);
    const i = counts.findIndex((n) => n > 0);
    let best;
    if (i < 0) {
      best = any || w === 0 ? { cost: 0, groups: [], left: [], spare: w } : { cost: wildCost(w), groups: [], left: [], leftWild: w, spare: 0 };
      memo.set(id, best);
      return best;
    }
    const consider = (cost, group, left, rest) => {
      const total = cost + rest.cost;
      if (!best || total < best.cost) {
        best = { cost: total, groups: group ? [group, ...rest.groups] : rest.groups, left: left ? [left, ...rest.left] : rest.left, leftWild: rest.leftWild, spare: rest.spare };
      }
    };

    // 1. Leave this card out.
    counts[i]--;
    consider(valueOfKey(i), null, i, search(w, any));
    counts[i]++;

    // 2. A book of its rank (any suits), topped up with wilds.
    const r = i % 11;
    const same = SUITS.map((_, s) => s * 11 + r);
    const pick = (idx, taken) => {
      if (idx === same.length) {
        const n = taken.reduce((a, b) => a + b.n, 0);
        if (!taken.some((t) => t.k === i && t.n > 0)) return;
        const need = Math.max(0, 3 - n);
        if (need > w) return;
        taken.forEach((t) => { counts[t.k] -= t.n; });
        const keys = taken.flatMap((t) => Array(t.n).fill(t.k));
        consider(0, { keys, wilds: need }, null, search(w - need, true));
        taken.forEach((t) => { counts[t.k] += t.n; });
        return;
      }
      const k = same[idx];
      for (let n = 0; n <= counts[k]; n++) pick(idx + 1, n ? [...taken, { k, n }] : taken);
    };
    pick(0, []);

    // 3. Runs in its suit through this card, with wilds filling gaps.
    const s = Math.floor(i / 11);
    for (let a = 0; a <= r; a++) {
      for (let b = Math.max(r, a + 2); b <= 10; b++) {
        // Each spot other than this card: a natural from the hand, or a wild.
        const spots = [];
        for (let p = a; p <= b; p++) if (p !== r) spots.push(s * 11 + p);
        const choose = (idx, used, wildsUsed) => {
          if (wildsUsed > w) return;
          if (idx === spots.length) {
            counts[i]--;
            used.forEach((k) => { counts[k]--; });
            consider(0, { keys: [i, ...used], wilds: wildsUsed }, null, search(w - wildsUsed, true));
            used.forEach((k) => { counts[k]++; });
            counts[i]++;
            return;
          }
          const k = spots[idx];
          if (counts[k] > 0) choose(idx + 1, [...used, k], wildsUsed);
          choose(idx + 1, used, wildsUsed + 1);
        };
        choose(0, [], 0);
      }
    }
    memo.set(id, best);
    return best;
  }

  const plan = search(totalWild, false);
  // Turn the plan's card kinds back into the actual cards.
  const pool = new Map();
  nat.forEach((c) => { const k = key(c); pool.set(k, [...(pool.get(k) || []), c]); });
  const wilds = [...jokers, ...rankWilds]; // jokers go into groups first
  const take = (k) => pool.get(k).shift();
  const groups = plan.groups.map((g) => [...g.keys.map(take), ...wilds.splice(0, g.wilds)]);
  if (plan.spare && groups.length) groups[0].push(...wilds.splice(0, plan.spare));
  const left = [...plan.left.map(take), ...wilds];
  return { cost: plan.cost, groups, left };
}

// ---------- game ----------

function say(s, t) {
  s.log.push(t);
  if (s.log.length > 30) s.log.shift();
}

function startRound(s) {
  const n = s.names.length;
  const deal = s.round + 3;
  s.deck = makeDeck();
  s.hands = s.names.map(() => s.deck.splice(0, deal));
  s.discard = [s.deck.pop()];
  s.turn = s.round % n;
  s.phase = 'draw';
  s.wentOut = null;
  s.drawn = null;
  s.laydowns = null;
  s.ready = s.names.map(() => false);
  say(s, `Round ${s.round + 1}: ${deal} cards, ${rankText(wildRankFor(s.round))}s are wild`);
}

function endRound(s) {
  const wild = wildRankFor(s.round);
  s.laydowns = s.hands.map((h, i) => {
    const lay = bestLayout(h, wild);
    const cost = i === s.wentOut ? 0 : lay.cost;
    s.scores[i] += cost;
    return { groups: lay.groups, left: i === s.wentOut ? [] : lay.left, cost };
  });
  say(s, `Round ${s.round + 1} over: ${s.names.map((nm, i) => `${nm} +${s.laydowns[i].cost}`).join(', ')}`);
  if (s.round + 1 >= ROUNDS) {
    const low = Math.min(...s.scores);
    s.winners = s.scores.map((x, i) => (x === low ? i : -1)).filter((i) => i >= 0);
    s.phase = 'over';
    say(s, `${s.winners.map((i) => s.names[i]).join(' & ')} win${s.winners.length > 1 ? '' : 's'} with ${low}!`);
  } else {
    s.phase = 'roundOver';
  }
}

function draw(s, from) {
  if (from === 'discard') return s.discard.pop();
  if (!s.deck.length) {
    // Reshuffle everything but the top discard.
    const top = s.discard.pop();
    s.deck = shuffle(s.discard);
    s.discard = [top];
  }
  return s.deck.pop();
}

const game = {
  name: 'Wild Eleven',
  blurb: 'Five-suit rummy over 11 rounds, with a wild card that changes every round.',
  tags: ['cards', 'rummy', 'five crowns', 'family', 'wild cards', 'books', 'runs', 'group'],
  minPlayers: 2,
  maxPlayers: 7,
  remote: true,
  options: [
    { id: 'helper', label: 'Show best groups helper', type: 'select', default: 'on', choices: [['on', 'Yes'], ['off', 'No']] },
  ],
  rules: 'Eleven rounds. Round 1 deals 3 cards and 3s are wild; each round deals one more card and the next rank is wild, up to 13 cards with Kings wild. Jokers are always wild. ' +
    'On your turn, draw from the deck or take the top discard, then discard one card. Make books (3+ of the same rank) and runs (3+ in a row in one suit); each needs at least one card that isn’t wild. ' +
    'Go out when every card but your discard fits into books and runs. Everyone else gets one last turn, then lays down what they can. Leftover cards count against you: face value, J 11, Q 12, K 13, the round’s wild 20, Jokers 50. Lowest total wins.',

  waitingFor(s) {
    if (s.phase === 'over') return [];
    if (s.phase === 'roundOver') return s.names.map((_, i) => i).filter((i) => !s.ready[i]);
    return [s.turn];
  },

  setup(names, options = {}) {
    const s = { names, opts: { helper: options.helper !== 'off' }, round: 0, scores: names.map(() => 0), winners: null, log: [] };
    startRound(s);
    return s;
  },

  viewFor(s, seat) {
    return {
      seat, names: s.names, round: s.round, rounds: ROUNDS, wild: wildRankFor(s.round), phase: s.phase, turn: s.turn,
      hand: s.hands[seat] ? s.hands[seat].slice() : null, drawn: s.turn === seat ? s.drawn : null,
      counts: s.hands.map((h) => h.length), top: s.discard[s.discard.length - 1] || null, deck: s.deck.length,
      wentOut: s.wentOut, scores: s.scores, laydowns: s.laydowns, ready: s.ready, helper: s.opts.helper,
      winner: s.winners, log: s.log.slice(-5),
    };
  },

  applyMove(s, seat, move) {
    if (s.phase === 'over') return 'The game is over.';
    const n = s.names.length;

    if (s.phase === 'roundOver') {
      if (move.type === 'continue') {
        if (seat !== 0) return 'Only the host can continue without waiting.';
        s.ready = s.names.map(() => true);
      } else if (move.type === 'ready') s.ready[seat] = true;
      else return 'Tap Ready for the next round.';
      if (s.ready.every(Boolean)) { s.round += 1; startRound(s); }
      return null;
    }

    if (seat !== s.turn) return "It isn't your turn.";
    const hand = s.hands[seat];

    if (s.phase === 'draw') {
      if (move.type !== 'draw') return 'Draw a card first.';
      if (move.from === 'discard' && !s.discard.length) return 'The discard pile is empty.';
      const card = draw(s, move.from === 'discard' ? 'discard' : 'deck');
      if (!card) return 'There are no cards to draw.';
      hand.push(card);
      s.drawn = card;
      s.phase = 'discard';
      say(s, `${s.names[seat]} ${move.from === 'discard' ? `took the ${label(card)}` : 'drew from the deck'}`);
      return null;
    }

    if (s.phase === 'discard') {
      if (move.type !== 'discard') return 'Discard a card.';
      const idx = hand.indexOf(move.card);
      if (idx < 0) return 'That card isn’t in your hand.';
      const rest = hand.filter((_, i) => i !== idx);
      const wild = wildRankFor(s.round);
      if (move.out && s.wentOut == null && bestLayout(rest, wild).cost !== 0) return 'Not every card fits into books and runs yet.';
      hand.splice(idx, 1);
      s.discard.push(move.card);
      s.drawn = null;
      say(s, `${s.names[seat]} discarded the ${label(move.card)}`);
      if (move.out && s.wentOut == null) {
        s.wentOut = seat;
        say(s, `${s.names[seat]} went out! Everyone else gets one last turn.`);
      }
      s.turn = (seat + 1) % n;
      s.phase = 'draw';
      if (s.wentOut != null && s.turn === s.wentOut) endRound(s);
      return null;
    }
    return 'Not now.';
  },

  render(view, root, send) {
    root.replaceChildren();
    const el = (tag, cls, text) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      return e;
    };
    const ui = (root.__we = root.__we || { pick: null, sort: 'suit' });
    const redraw = () => game.render(view, root, send);
    const wild = view.wild;
    const cardNode = (c, opts = {}) => {
      const node = el(opts.onClick ? 'button' : 'div', `we-card ${isJoker(c) ? 'joker' : 's-' + suitOf(c)}`
        + (isWild(c, wild) ? ' wild' : '') + (opts.picked ? ' picked' : '') + (opts.fresh ? ' fresh' : '') + (opts.small ? ' small' : ''));
      if (isJoker(c)) {
        node.append(el('span', 'we-rank', '🃏'));
        if (!opts.small) node.append(el('span', 'we-suit', 'Joker'));
      } else {
        node.append(el('span', 'we-rank', rankText(rankOf(c))), el('span', 'we-suit', SUIT_SYMBOL[suitOf(c)]));
      }
      if (isWild(c, wild) && !opts.small) node.append(el('span', 'we-tag', 'wild'));
      node.setAttribute('aria-label', label(c) + (isWild(c, wild) ? ' (wild)' : ''));
      if (opts.onClick) { node.type = 'button'; node.addEventListener('click', opts.onClick); }
      return node;
    };
    const myTurn = view.hand && view.phase !== 'over' && view.phase !== 'roundOver' && view.turn === view.seat;
    if (!myTurn || view.phase !== 'discard') ui.pick = null;

    // Scores
    const board = el('div', 'we-scores');
    view.names.forEach((nm, i) => {
      const b = el('div', 'we-score' + (i === view.turn && view.phase !== 'roundOver' && view.phase !== 'over' ? ' active' : '') + (i === view.seat ? ' mine' : ''));
      b.append(el('span', '', nm), el('strong', '', String(view.scores[i])),
        el('small', '', view.phase === 'roundOver' || view.phase === 'over' ? '' : `${view.counts[i]} cards${i === view.wentOut ? ' · out' : ''}`));
      board.append(b);
    });
    root.append(board);
    root.append(el('p', 'we-round', `Round ${view.round + 1} of ${view.rounds} · ${view.round + 3} cards · ${rankText(wild)}s and Jokers are wild`));

    // Status
    let status;
    if (view.phase === 'over') status = view.winner.includes(view.seat) ? 'You win!' : `${view.winner.map((i) => view.names[i]).join(' & ')} win`;
    else if (view.phase === 'roundOver') status = 'Round over';
    else if (myTurn) status = view.phase === 'draw' ? 'Your turn — draw a card' : 'Pick a card to discard';
    else status = `${view.names[view.turn]} is playing`;
    root.append(el('p', 'status' + (myTurn ? ' mine' : ''), status));
    if (view.wentOut != null && view.phase !== 'roundOver' && view.phase !== 'over') {
      root.append(el('p', 'we-out', view.wentOut === view.seat ? 'You went out! Everyone else gets one last turn.'
        : `${view.names[view.wentOut]} went out${myTurn ? ' — this is your last turn' : ''}.`));
    }

    // Round results
    if (view.laydowns && (view.phase === 'roundOver' || view.phase === 'over')) {
      const box = el('section', 'we-results');
      view.names.forEach((nm, i) => {
        const lay = view.laydowns[i];
        const row = el('div', 'we-result');
        row.append(el('strong', '', `${i === view.seat ? 'You' : nm}: +${lay.cost}${i === view.wentOut ? ' (went out)' : ''}`));
        const cards = el('div', 'we-lay');
        lay.groups.forEach((g) => { const grp = el('span', 'we-group'); g.forEach((c) => grp.append(cardNode(c, { small: true }))); cards.append(grp); });
        if (lay.left.length) { const grp = el('span', 'we-group left'); lay.left.forEach((c) => grp.append(cardNode(c, { small: true }))); cards.append(grp); }
        row.append(cards);
        box.append(row);
      });
      if (view.phase === 'roundOver') {
        const mine = view.ready[view.seat];
        const btn = el('button', 'primary big', mine ? 'Waiting for others…' : 'Ready for the next round');
        btn.disabled = mine;
        btn.addEventListener('click', () => send({ type: 'ready' }));
        box.append(btn);
        const waiting = view.names.filter((_, i) => !view.ready[i]);
        if (waiting.length) box.append(el('p', 'note', `Waiting for: ${waiting.join(', ')}`));
        if (view.seat === 0 && waiting.length) {
          const go = el('button', 'quiet', 'Continue without waiting');
          go.addEventListener('click', () => send({ type: 'continue' }));
          box.append(go);
        }
      }
      root.append(box);
    }

    // Piles
    if (view.phase === 'draw' || view.phase === 'discard') {
      const piles = el('div', 'we-piles');
      const deck = el(myTurn && view.phase === 'draw' ? 'button' : 'div', 'we-deck');
      deck.append(el('span', '', 'Deck'), el('small', '', `${view.deck} left`));
      if (myTurn && view.phase === 'draw') { deck.type = 'button'; deck.addEventListener('click', () => send({ type: 'draw', from: 'deck' })); }
      const pile = el('div', 'we-discard');
      if (view.top) pile.append(cardNode(view.top, myTurn && view.phase === 'draw' ? { onClick: () => send({ type: 'draw', from: 'discard' }) } : {}));
      pile.append(el('small', '', myTurn && view.phase === 'draw' ? 'Tap to take' : 'Discard'));
      piles.append(deck, pile);
      root.append(piles);
    }

    // Hand
    if (view.hand && view.phase !== 'roundOver' && view.phase !== 'over') {
      const order = (c) => (isWild(c, wild) ? 1000 : 0) + (ui.sort === 'suit' ? SUITS.indexOf(suitOf(c)) * 20 + rankOf(c) : rankOf(c) * 10 + SUITS.indexOf(suitOf(c)));
      const sorted = view.hand.slice().sort((a, b) => order(a) - order(b));
      const head = el('div', 'we-hand-head');
      head.append(el('span', '', 'Your hand'));
      const sortBtn = el('button', 'quiet small', ui.sort === 'suit' ? 'Sort by rank' : 'Sort by suit');
      sortBtn.addEventListener('click', () => { ui.sort = ui.sort === 'suit' ? 'rank' : 'suit'; redraw(); });
      head.append(sortBtn);
      root.append(head);
      const hand = el('div', 'we-hand');
      sorted.forEach((c) => hand.append(cardNode(c, {
        picked: ui.pick === c, fresh: view.drawn === c,
        onClick: myTurn && view.phase === 'discard' ? () => { ui.pick = ui.pick === c ? null : c; redraw(); } : null,
      })));
      root.append(hand);

      if (myTurn && view.phase === 'discard') {
        const rest = ui.pick ? view.hand.filter((c) => c !== ui.pick) : null;
        const canOut = rest && view.wentOut == null && bestLayout(rest, wild).cost === 0;
        const row = el('div', 'row we-actions');
        const d = el('button', canOut ? '' : 'primary', ui.pick ? `Discard ${label(ui.pick)}` : 'Pick a card to discard');
        d.disabled = !ui.pick;
        d.addEventListener('click', () => send({ type: 'discard', card: ui.pick }));
        row.append(d);
        if (canOut) {
          const o = el('button', 'primary', 'Discard and go out');
          o.addEventListener('click', () => send({ type: 'discard', card: ui.pick, out: true }));
          row.append(o);
        }
        root.append(row);
      }

      // Helper: the best way to group the hand right now.
      if (view.helper) {
        const base = myTurn && view.phase === 'discard' && ui.pick ? view.hand.filter((c) => c !== ui.pick) : view.hand;
        const lay = bestLayout(base, wild);
        const box = el('section', 'we-helper');
        box.append(el('p', 'note', ui.pick && myTurn ? `Best groups after discarding the ${label(ui.pick)} — ${lay.cost} points left over` : `Best groups — ${lay.cost} points left over if the round ended now`));
        const cards = el('div', 'we-lay');
        lay.groups.forEach((g) => { const grp = el('span', 'we-group'); g.forEach((c) => grp.append(cardNode(c, { small: true }))); cards.append(grp); });
        if (lay.left.length) { const grp = el('span', 'we-group left'); lay.left.forEach((c) => grp.append(cardNode(c, { small: true }))); cards.append(grp); }
        box.append(cards);
        root.append(box);
      }
    }

    const log = el('ul', 'log');
    view.log.forEach((l) => log.append(el('li', '', l)));
    root.append(log);
  },

  styles: `
.we-scores { display: grid; grid-template-columns: repeat(auto-fill, minmax(5.2rem, 1fr)); gap: 0.4rem; margin-top: 0.5rem; }
.we-score { display: grid; justify-items: center; border: 1.5px solid var(--felt-line); border-radius: 10px; padding: 0.3rem; text-align: center; }
.we-score.active { border-color: var(--brass); }
.we-score.mine span { color: var(--brass); }
.we-score span { font-size: 0.8rem; color: var(--muted); }
.we-score strong { font-family: var(--serif); font-size: 1.2rem; }
.we-score small { font-size: 0.7rem; color: var(--muted); }
.we-round { text-align: center; color: var(--muted); font-size: 0.85rem; margin: 0.4rem 0 0; }
.we-out { text-align: center; background: rgba(212, 173, 58, 0.18); border-radius: 10px; padding: 0.4rem; }
.we-piles { display: flex; justify-content: center; gap: 1.2rem; margin: 0.8rem 0; }
.we-deck { width: 4.2rem; height: 5.8rem; border-radius: 10px; display: grid; place-content: center; text-align: center; gap: 0.2rem; padding: 0;
  background: repeating-linear-gradient(45deg, #2a4f8f 0 6px, #213f74 6px 12px); color: #fff; border: 3px solid #f3efe2; font-weight: 700; }
.we-deck small { font-weight: 400; font-size: 0.7rem; }
button.we-deck { cursor: pointer; outline: 2px solid var(--brass); outline-offset: 2px; }
.we-discard { display: grid; justify-items: center; gap: 0.3rem; }
.we-discard small { color: var(--muted); font-size: 0.75rem; }
.we-card { position: relative; width: 3.1rem; height: 4.4rem; border-radius: 8px; background: #fffdf6; border: 2px solid #1b1b1b; display: grid; align-content: center; justify-items: center; padding: 0; gap: 0; min-height: 0; box-shadow: 0 2px 0 rgba(0,0,0,0.35); }
.we-card .we-rank { font: 800 1.15rem/1 var(--sans); }
.we-card .we-suit { font-size: 1.15rem; line-height: 1.1; }
.we-card.joker .we-suit { font-size: 0.6rem; font-weight: 700; }
.we-card.s-X { color: #b8860b; } .we-card.s-H { color: #c4262e; } .we-card.s-C { color: #1f7a3d; } .we-card.s-S { color: #1b1b1b; } .we-card.s-D { color: #1f5fbf; }
.we-card.joker { color: #6a2fb0; }
.we-card.wild { box-shadow: 0 0 0 2px var(--brass), 0 2px 0 rgba(0,0,0,0.35); }
.we-card .we-tag { position: absolute; bottom: 2px; font-size: 0.5rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; color: #8a6300; }
.we-card.small { width: 2.1rem; height: 2.9rem; border-width: 1.5px; border-radius: 6px; }
.we-card.small .we-rank, .we-card.small .we-suit { font-size: 0.8rem; }
button.we-card { cursor: pointer; }
.we-card.picked { transform: translateY(-10px); outline: 3px solid var(--brass); outline-offset: 1px; }
.we-card.fresh::after { content: 'new'; position: absolute; top: -0.55rem; right: -0.35rem; background: var(--brass); color: #1a1a1a; font-size: 0.55rem; font-weight: 800; border-radius: 6px; padding: 0 0.25rem; }
.we-hand-head { display: flex; justify-content: space-between; align-items: center; color: var(--muted); font-size: 0.85rem; margin-top: 0.6rem; }
.we-hand-head .small { min-height: 2rem; padding: 0 0.6rem; font-size: 0.8rem; }
.we-hand { display: flex; flex-wrap: wrap; gap: 0.35rem; justify-content: center; margin: 0.7rem 0; padding-top: 0.4rem; }
.we-actions { justify-content: center; flex-wrap: wrap; }
.we-helper { margin: 0.6rem 0; }
.we-lay { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.3rem; }
.we-group { display: inline-flex; gap: 2px; padding: 3px; border-radius: 8px; background: rgba(212, 173, 58, 0.22); }
.we-group.left { background: rgba(196, 38, 46, 0.25); }
.we-results { display: grid; gap: 0.6rem; margin: 0.6rem 0; }
.we-result { border-left: 3px solid var(--felt-line); padding-left: 0.6rem; }
`,
};

export default game;
