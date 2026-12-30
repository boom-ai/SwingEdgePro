// The lines under an option pick: what to do now, what one lot costs and risks, and whether the price shown is old.
const f = (n) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), rs = (n) => '₹' + Math.round(n).toLocaleString('en-IN');
const at = (t) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
export const STUCK = 180e3; // an option price that has not changed for 3 minutes is marked as old
export function optionNote(p, { amt, now, open }) { // -> [[tone, text]]
  const out = [], put = p.side === 'PE';
  if (p.trigger != null) {
    if (p.waiting && p.held) out.push(['a', `Trigger hit, but do not buy: ${p.held}.`]);
    else if (p.waiting) out.push(['a', `Wait. Buy only when ${p.underlying} goes ${put ? 'below' : 'above'} ${f(p.trigger)}${p.spot ? ` (now ${f(p.spot)})` : ''}. Cancelled ${put ? 'above' : 'below'} ${f(p.cancel)} or at 2 pm.`]);
    else out.push(['g', `Trigger hit. Do not pay more than ${f(p.maxBuy)}. Sell by 3 pm.`]);
  } else out.push(['m', 'Sell by 3 pm today.']);
  const cost = p.buy * p.lot, risk = (p.buy - p.stop) * p.lot, over = cost > amt;
  out.push([over ? 'r' : 'm', `1 lot costs ${p.waiting ? 'about ' : ''}${rs(cost)} and loses about ${rs(risk)} at the stop.${over ? ` That is more than your ${rs(amt)} per trade.` : ''}`]);
  if (p.ask) out.push(['m', `Buyers ${f(p.bid)}, sellers ${f(p.ask)}.`]);
  else if (open && p.movedAt && now - p.movedAt > STUCK) out.push(['r', `Price has not changed since ${at(p.movedAt)}. Check it in mStock first.`]);
  return out;
}
