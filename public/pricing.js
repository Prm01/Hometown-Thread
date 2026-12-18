/* Shared by the browser and the Node server: delivery speeds, offers and the bill.
   The server recomputes every bill with this file, so the price a shopper sees is the price charged. */
(function (root) {
  const SPEEDS = {
    hour: { n: 'Express delivery', fee: 29, maxKm: 12 },
    slot: { n: 'Scheduled', fee: 0, maxKm: 12 },
    pickup: { n: 'Pick up at the shop', fee: 0, maxKm: Infinity }
  };
  // Express delivery time from a shop: ~20 min for the shop to pack and hand over, then ~3.5 min per km
  // in city traffic (about 17 km/h), rounded up to 5 minutes. 1 km ≈ 25 min, 5 km ≈ 40 min, 10 km ≈ 55 min.
  const deliverMin = km => Math.ceil((20 + km * 3.5) / 5) * 5;
  const TIPS = [0, 20, 30, 50];
    const PLUS = { days: 30, price: 0 };   // prototype: a free 30-day trial, no payment

  // Offers. `check` returns a reason it can't be used, or null.
  const OFFERS = {
    WELCOME100: { t: '₹100 off your first order', d: 'On orders of ₹999 or more, first order only',
      check: c => c.firstOrder ? (c.sub >= 999 ? null : `Add ${inr(999 - c.sub)} more to use this`) : 'Only for your first order',
      off: c => 100 },
    FESTIVE15: { t: '15% off, up to ₹500', d: 'On orders of ₹2,999 or more',
      check: c => c.sub >= 2999 ? null : `Add ${inr(2999 - c.sub)} more to use this`,
      off: c => Math.min(500, Math.round(c.sub * 0.15)) },
    FREEDEL: { t: 'Free express delivery', d: 'Express delivery, orders of ₹1,499 or more',
      check: c => c.speed !== 'hour' ? 'Choose express delivery' : c.sub >= 1499 ? null : `Add ${inr(1499 - c.sub)} more to use this`,
      off: c => c.fee },
    TRYHOME: { t: '₹75 off when you try at the door', d: 'Turn on “Try at the door”, any order',
      check: c => c.tryd && c.speed !== 'pickup' ? null : 'Turn on “Try at the door” to use this',
      off: c => 75 }
  };
  const inr = n => '₹' + Math.round(n).toLocaleString('en-IN');

  /* bill({ lines:[{price,qty,store}], speed, coupon, tip, plus, firstOrder, tryd })
     → { sub, fee, feeWaived, discount, coupon, couponError, tip, donate, total } */
  function bill(o) {
    const lines = o.lines || [];
    const sub = lines.reduce((a, l) => a + l.price * l.qty, 0);
    const shops = new Set(lines.map(l => l.store)).size;
    const speed = SPEEDS[o.speed] ? o.speed : 'hour';
    const fullFee = SPEEDS[speed].fee * shops;
    const fee = o.plus ? 0 : fullFee;
    const code = String(o.coupon || '').trim().toUpperCase();
    let discount = 0, couponError = null, coupon = null;
    if (code) {
      const of = OFFERS[code];
      const ctx = { sub, fee, speed, firstOrder: !!o.firstOrder, tryd: !!o.tryd };
      if (!of) couponError = 'That code isn’t valid';
      else if ((couponError = of.check(ctx))) { /* not eligible */ }
      else if (code === 'FREEDEL' && o.plus) couponError = 'Delivery is already free with Plus';
      else { coupon = code; discount = Math.min(sub, of.off(ctx)); }
    }
    const tip = TIPS.includes(+o.tip) && speed !== 'pickup' ? +o.tip : 0;
    const donate = 0;
    return { sub, shops, speed, fee, fullFee, feeWaived: fullFee - fee, discount, coupon, couponError, tip, donate,
      total: sub + fee - discount + tip + donate };
  }

  const api = { SPEEDS, OFFERS, TIPS, PLUS, deliverMin, bill, inr };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Pricing = api;
})(this);
