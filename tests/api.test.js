// Run with: npm test  (uses a throwaway database)
const os = require('os');
const path = require('path');
const fs = require('fs');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-test-'));
process.env.DEMO_PIN = '1234';

const test = require('node:test');
const Pricing = require('../public/pricing.js');
const assert = require('node:assert/strict');
const app = require('../server/index.js');

let base, server;
test.before(() => new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
test.after(() => { server.close(); setTimeout(() => process.exit(0), 50); });

async function call(method, url, body, headers = {}) {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

test('shopper reserves, store confirms, stock is locked and released', async () => {
  const s = await call('POST', '/api/auth/shopper', { name: 'Test' });
  assert.equal(s.status, 200);
  const shopper = { Authorization: 'Bearer ' + s.body.token };

  const bad = await call('POST', '/api/auth/merchant', { storeId: 'raymond', pin: '0000' });
  assert.equal(bad.status, 401);
  const m = await call('POST', '/api/auth/merchant', { storeId: 'raymond', pin: '1234' });
  assert.equal(m.status, 200);
  const merchant = { 'X-Merchant-Token': m.body.token };

  const before = (await call('GET', '/api/state')).body.products.find(p => p.id === 'p1').stock.L;
  const o = await call('POST', '/api/orders', { type: 'reserve', productId: 'p1', size: 'L', hold: 2 }, shopper);
  assert.equal(o.status, 201);
  let st = (await call('GET', '/api/state', null, shopper)).body;
  assert.equal(st.products.find(p => p.id === 'p1').stock.L, before - 1);
  assert.equal(st.orders[0].status, 'new');

  // only one unit of L existed: the next reservation must be refused
  const sold = await call('POST', '/api/orders', { type: 'reserve', productId: 'p1', size: 'L' }, shopper);
  assert.equal(sold.status, 409);

  // shoppers can't change order status; stores can, following the rules
  assert.equal((await call('PATCH', `/api/orders/${o.body.id}`, { status: 'held' }, shopper)).status, 401);
  assert.equal((await call('PATCH', `/api/orders/${o.body.id}`, { status: 'out' }, merchant)).status, 409);
  assert.equal((await call('PATCH', `/api/orders/${o.body.id}`, { status: 'held' }, merchant)).status, 200);
  assert.equal((await call('PATCH', `/api/orders/${o.body.id}`, { status: 'cancel' }, merchant)).status, 200);
  st = (await call('GET', '/api/state', null, shopper)).body;
  assert.equal(st.products.find(p => p.id === 'p1').stock.L, before);
});

test('a store cannot touch another store’s products', async () => {
  const m = await call('POST', '/api/auth/merchant', { storeId: 'pantaloons', pin: '1234' });
  const r = await call('PATCH', '/api/products/p1', { price: 1 }, { 'X-Merchant-Token': m.body.token });
  assert.equal(r.status, 404);
});

test('store adds a product with validation', async () => {
  const m = await call('POST', '/api/auth/merchant', { storeId: 'kalaniketan', pin: '1234' });
  const h = { 'X-Merchant-Token': m.body.token };
  assert.equal((await call('POST', '/api/products', { name: '', type: 'kurta', col: '#aa3355', price: 100, cats: ['women'], stock: { M: 1 } }, h)).status, 400);
  const ok = await call('POST', '/api/products', { name: 'Mirror-work kurti', type: 'kurta', col: '#aa3355', price: 1499, cats: ['women'], stock: { S: 1, M: 2 } }, h);
  assert.equal(ok.status, 201);
  const p = (await call('GET', '/api/state')).body.products.find(x => x.id === ok.body.id);
  assert.equal(p.store, 'kalaniketan');
  assert.equal(p.fam, 'red');
});

test('assistant understands a plain-language request', async () => {
  const r = await call('POST', '/api/assistant', { q: 'black shirt size M under 1500' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.chips.slice(0, 4), ['Black', 'Shirt', 'Size M', 'Under ₹1,500']);
  assert.ok(r.body.items.length >= 2);
});

test('after a demo reset, old shopper sign-ins are dropped instead of failing', async () => {
  const s = await call('POST', '/api/auth/shopper', { name: 'Old' });
  await call('POST', '/api/admin/reset');
  const st = await call('GET', '/api/state', null, { Authorization: 'Bearer ' + s.body.token });
  assert.equal(st.body.me.shopper, null);
  const o = await call('POST', '/api/orders', { type: 'reserve', productId: 'p4', size: 'M' }, { Authorization: 'Bearer ' + s.body.token });
  assert.equal(o.status, 401);
});

test('cart checkout locks stock for every line, or nothing at all', async () => {
  const s = await call('POST', '/api/auth/shopper', { name: 'Cart' });
  const h = { Authorization: 'Bearer ' + s.body.token };
  const st0 = (await call('GET', '/api/state')).body.products;
  const a = st0.find(p => !p.hidden && Object.values(p.stock).some(n => n >= 2));
  const za = Object.keys(a.stock).find(z => a.stock[z] >= 2);
  const b = st0.find(p => p.id !== a.id && !p.hidden && p.store !== a.store && Object.values(p.stock).some(n => n >= 1));
  const zb = Object.keys(b.stock).find(z => b.stock[z] >= 1);

  // asking for more than exists fails and leaves stock untouched
  const over = await call('POST', '/api/checkout', { items: [{ productId: a.id, size: za, qty: 1 }, { productId: b.id, size: zb, qty: 999 }] }, h);
  assert.equal(over.status, 409);
  assert.equal((await call('GET', '/api/state')).body.products.find(p => p.id === a.id).stock[za], a.stock[za]);

  const ok = await call('POST', '/api/checkout', { items: [{ productId: a.id, size: za, qty: 2 }, { productId: b.id, size: zb, qty: 1 }], pay: 'cod' }, h);
  assert.equal(ok.status, 201);
  assert.equal(ok.body.ids.length, 2);
  const st1 = (await call('GET', '/api/state', null, h)).body;
  assert.equal(st1.products.find(p => p.id === a.id).stock[za], a.stock[za] - 2);
  const oa = st1.orders.find(o => o.pid === a.id);
  assert.equal(oa.qty, 2);
  assert.equal(oa.total, a.price * 2 + 29); // one delivery fee per store
  assert.equal((await call('POST', '/api/checkout', { items: [] }, h)).status, 400);
  assert.equal((await call('POST', '/api/checkout', { items: [{ productId: a.id, size: za }] })).status, 401);
});

// reads named events from the live stream
function listen(ticket) {
  const events = [];
  const ctrl = new AbortController();
  const ready = fetch(base + '/api/events?ticket=' + ticket, { signal: ctrl.signal }).then(async r => {
    const rd = r.body.getReader(); let buf = '';
    (async () => { try { for (;;) { const { value, done } = await rd.read(); if (done) break; buf += Buffer.from(value).toString();
      let i; while ((i = buf.indexOf('\n\n')) >= 0) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = /event: (\w+)/.exec(chunk), d = /data: (.*)/.exec(chunk); if (ev && d && ev[1] === 'call') events.push(JSON.parse(d[1])); } } } catch (e) { } })();
  });
  const wait = async (pred, ms = 2000) => { const t = Date.now(); while (Date.now() - t < ms) { const e = events.find(pred); if (e) return e; await new Promise(r => setTimeout(r, 20)); } throw new Error('event not received'); };
  return { ready, wait, close: () => ctrl.abort() };
}

test('calls ring the right store and pass signals only between the two sides', async () => {
  const s = await call('POST', '/api/auth/shopper', { name: 'Caller' });
  const sh = { Authorization: 'Bearer ' + s.body.token };
  const m = await call('POST', '/api/auth/merchant', { storeId: 'kalaniketan', pin: '1234' });
  const mh = { 'X-Merchant-Token': m.body.token };
  const other = await call('POST', '/api/auth/merchant', { storeId: 'raymond', pin: '1234' });
  const oh = { 'X-Merchant-Token': other.body.token };

  const tStore = (await call('POST', '/api/events/ticket', { as: ['store'] }, mh)).body.ticket;
  const tShop = (await call('POST', '/api/events/ticket', { as: ['shopper'] }, sh)).body.ticket;
  const store = listen(tStore), shopper = listen(tShop);
  await store.ready; await shopper.ready; await new Promise(r => setTimeout(r, 50));

  assert.equal((await call('POST', '/api/calls', { storeId: 'kalaniketan', kind: 'video' })).status, 401);
  // a video call needs your video token to be called first (it goes through the shop queue)
  const early = await call('POST', '/api/calls', { storeId: 'kalaniketan', kind: 'video' }, sh);
  assert.equal(early.status, 409);
  assert.match(early.body.error, /queue/);
  const tok = await call('POST', '/api/queue', { storeId: 'kalaniketan', kind: 'video' }, sh);
  assert.equal((await call('PATCH', '/api/queue/' + tok.body.id, { status: 'called' }, mh)).status, 200);
  const c = await call('POST', '/api/calls', { storeId: 'kalaniketan', kind: 'video' }, sh);
  assert.equal(c.status, 201);
  assert.equal(c.body.storeOnline, true);
  const ring = await store.wait(e => e.type === 'ring');
  assert.match(ring.customer, /^Caller · token #\d+$/);
  assert.equal(ring.kind, 'video');

  // another store and the shopper cannot answer this call
  assert.equal((await call('POST', `/api/calls/${c.body.id}/signal`, { type: 'accept' }, oh)).status, 403);
  assert.equal((await call('POST', `/api/calls/${c.body.id}/signal`, { type: 'accept' }, sh)).status, 403);

  assert.equal((await call('POST', `/api/calls/${c.body.id}/signal`, { type: 'accept' }, mh)).status, 200);
  await shopper.wait(e => e.type === 'accept');
  await call('POST', `/api/calls/${c.body.id}/signal`, { type: 'offer', data: { type: 'offer', sdp: 'x' } }, sh);
  const offer = await store.wait(e => e.type === 'offer');
  assert.equal(offer.data.sdp, 'x');
  await call('POST', `/api/calls/${c.body.id}/signal`, { type: 'end' }, sh);
  await store.wait(e => e.type === 'end');
  assert.equal((await call('POST', `/api/calls/${c.body.id}/signal`, { type: 'ice' }, sh)).status, 404);

  const log = (await call('GET', '/api/state', null, mh)).body.calls;
  assert.equal(log[0].status, 'completed');
  assert.equal(log[0].who, 'Caller');
  assert.equal((await call('GET', '/api/state', null, sh)).body.calls.length, 0); // shoppers don't see store call logs
  store.close(); shopper.close();
});

test('delivery speeds: express time depends on distance, far shops are pickup only; fees per speed', async () => {
  const s = await call('POST', '/api/auth/shopper', { name: 'Fast' });
  const h = { Authorization: 'Bearer ' + s.body.token };
  const st = (await call('GET', '/api/state')).body;
  const km = id => st.stores.find(x => x.id === id).km;
  const inStock = p => !p.hidden && Object.values(p.stock).some(n => n >= 1);
  const near = st.products.find(p => inStock(p) && km(p.store) <= 2);
  const far = st.products.find(p => inStock(p) && km(p.store) > 12) || st.products.find(p => inStock(p) && km(p.store) > 5);
  const z = p => Object.keys(p.stock).find(k => p.stock[k] >= 1);

  const t0 = Date.now();
  const ok = await call('POST', '/api/checkout', { items: [{ productId: near.id, size: z(near), qty: 1 }], pay: 'upi', speed: 'hour', tryd: true }, h);
  assert.equal(ok.status, 201);
  const o = (await call('GET', '/api/state', null, h)).body.orders.find(x => x.id === ok.body.ids[0]);
  assert.equal(o.speed, 'hour');
  assert.equal(o.tryd, true);
  assert.equal(o.total, near.price + 29);
  const mins = (o.eta - t0) / 60000;
  assert.ok(mins >= 24.9 && mins <= 30.1, 'express from under 2 km takes 25-30 min, got ' + mins);
  assert.equal(Pricing.deliverMin(10), 55, 'a shop 10 km away takes about 55 min');

  if (km(far.store) > 12) {
    const no = await call('POST', '/api/checkout', { items: [{ productId: far.id, size: z(far), qty: 1 }], speed: 'hour' }, h);
    assert.equal(no.status, 409);
    assert.match(no.body.error, /too far/);
  }
  const old = await call('POST', '/api/checkout', { items: [{ productId: near.id, size: z(near), qty: 1 }], speed: 'flash' }, h);
  assert.equal(old.status, 201, 'an unknown speed falls back to express');

  const pick = await call('POST', '/api/orders', { type: 'order', productId: far.id, size: z(far), speed: 'pickup' }, h);
  assert.equal(pick.status, 201);
  const po = (await call('GET', '/api/state', null, h)).body.orders.find(x => x.id === pick.body.id);
  assert.equal(po.speed, 'pickup');
  assert.equal(po.total, far.price);
});

test('offers, membership, tip, schedule and reviews', async () => {
  const s = await call('POST', '/api/auth/shopper', { name: 'Offers' });
  const h = { Authorization: 'Bearer ' + s.body.token };
  let st = (await call('GET', '/api/state', null, h)).body;
  assert.equal(st.me.shopper.firstOrder, true);
  assert.ok(st.reviews.length >= 5, 'sample reviews are seeded');
  const km = id => st.stores.find(x => x.id === id).km;
  const p = st.products.find(x => !x.hidden && x.price >= 1000 && km(x.store) <= 2 && Object.values(x.stock).some(n => n >= 1));
  const z = Object.keys(p.stock).find(k => p.stock[k] >= 1);

  // a code you can't use is refused and nothing is ordered
  const bad = await call('POST', '/api/checkout', { items: [{ productId: p.id, size: z }], coupon: 'NOPE' }, h);
  assert.equal(bad.status, 409);

  // scheduled for tomorrow 11 AM with WELCOME100 and a ₹20 tip (the old ₹5 round-up is gone)
  const ok = await call('POST', '/api/checkout', { items: [{ productId: p.id, size: z }], speed: 'slot', day: 1, slot: 11, coupon: 'welcome100', tip: 20, donate: true, note: 'Leave at the door' }, h);
  assert.equal(ok.status, 201);
  assert.equal(ok.body.total, p.price + 0 - 100 + 20);
  st = (await call('GET', '/api/state', null, h)).body;
  const o = st.orders.find(x => x.id === ok.body.ids[0]);
  assert.equal(o.coupon, 'WELCOME100');
  assert.equal(o.note, 'Leave at the door');
  const eta = new Date(o.eta);
  assert.equal(eta.getHours(), 11);
  assert.equal(st.me.shopper.firstOrder, false);

  // WELCOME100 only works once
  const again = await call('POST', '/api/checkout', { items: [{ productId: p.id, size: z }], coupon: 'WELCOME100' }, h);
  assert.equal(again.status, 409);

  // Plus makes delivery free
  assert.equal((await call('POST', '/api/plus', {}, h)).status, 200);
  const q = st.products.find(x => x.id !== p.id && !x.hidden && km(x.store) <= 2 && Object.values(x.stock).some(n => n >= 1));
  const zq = Object.keys(q.stock).find(k => q.stock[k] >= 1);
  const pl = await call('POST', '/api/checkout', { items: [{ productId: q.id, size: zq }], speed: 'hour' }, h);
  assert.equal(pl.body.total, q.price);

  // reviews need a completed order
  assert.equal((await call('POST', '/api/reviews', { orderId: pl.body.ids[0], rating: 5 }, h)).status, 409);
});

test('shops upload photos, set cost price and post new arrivals; cost stays private', async () => {
  const m = await call('POST', '/api/auth/merchant', { storeId: 'raymond', pin: '1234' });
  const h = { 'x-merchant-token': m.body.token };
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const up = await fetch(base + '/api/uploads', { method: 'POST', headers: { 'Content-Type': 'image/png', ...h }, body: png });
  assert.equal(up.status, 201);
  const { url } = await up.json();
  assert.match(url, /^\/uploads\/[a-f0-9]{24}\.png$/);
  assert.equal((await fetch(base + url)).status, 200);
  // not an image, or not a shop: refused
  assert.equal((await fetch(base + '/api/uploads', { method: 'POST', headers: { 'Content-Type': 'image/png', ...h }, body: Buffer.from('hello world, not a png') })).status, 400);
  assert.equal((await fetch(base + '/api/uploads', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: png })).status, 401);

  const p = await call('POST', '/api/products', { name: 'Linen shirt', type: 'shirt', col: '#aabbcc', price: 1999, cost: 1100, cats: ['men'], stock: { M: 2 }, img: url }, h);
  assert.equal(p.status, 201);
  assert.equal((await call('POST', '/api/products', { name: 'Bad', type: 'shirt', col: '#aabbcc', price: 10, cats: ['men'], stock: { M: 1 }, img: 'https://evil.example/x.jpg' }, h)).status, 400);
  const mine = (await call('GET', '/api/state', null, h)).body.products.find(x => x.id === p.body.id);
  assert.equal(mine.img, url);
  assert.equal(mine.cost, 1100);
  const pub = (await call('GET', '/api/state')).body.products.find(x => x.id === p.body.id);
  assert.equal(pub.cost, undefined);

  assert.equal((await call('POST', '/api/posts', { img: url, text: 'New linen shirts!', productId: p.body.id }, h)).status, 201);
  const posts = (await call('GET', '/api/state')).body.posts;
  assert.equal(posts[0].text, 'New linen shirts!');
  assert.equal((await call('POST', '/api/posts', { img: url })).status, 401);
});

test('simulator: sample orders arrive and orders run to delivery on their own', async () => {
  const m = await call('POST', '/api/auth/merchant', { storeId: 'kalaniketan', pin: '1234' });
  const h = { 'x-merchant-token': m.body.token };
  assert.equal((await call('POST', '/api/sim', { orders: true })).status, 401);
  const on = await call('POST', '/api/sim', { orders: true, auto: true }, h);
  assert.equal(on.status, 200);
  assert.equal(on.body.auto, true);
  const t0 = Date.now() + 3000;
  app.simTick(t0);
  let mine = (await call('GET', '/api/state', null, h)).body.orders.filter(o => o.sim);
  assert.ok(mine.length >= 1, 'a sample order was placed');
  const id = mine[0].id;
  // walk the clock forward: packed, out (with an arrival time), then delivered
  app.simTick(t0 + 6000); app.simTick(t0 + 13000);
  let o = (await call('GET', '/api/state', null, h)).body.orders.find(x => x.id === id);
  assert.equal(o.status, 'out');
  assert.ok(o.arrive > t0);
  app.simTick(o.arrive + 1000);
  o = (await call('GET', '/api/state', null, h)).body.orders.find(x => x.id === id);
  assert.equal(o.status, 'done');
  await call('POST', '/api/sim', { orders: false, auto: false }, h);
});

test('shop queue: take a token, see your place and wait, step back once, get called and served', async () => {
  const a = await call('POST', '/api/auth/shopper', { name: 'Queuer' });
  const b = await call('POST', '/api/auth/shopper', { name: 'Second' });
  const ha = { Authorization: 'Bearer ' + a.body.token }, hb = { Authorization: 'Bearer ' + b.body.token };
  const m = await call('POST', '/api/auth/merchant', { storeId: 'kalaniketan', pin: '1234' });
  const hm = { 'x-merchant-token': m.body.token };
  await call('POST', '/api/queue/settings', { open: true, qmin: 6, desks: 1 }, hm);

  const sum0 = (await call('GET', '/api/state')).body.queue.summary.find(x => x.store === 'kalaniketan');
  const t = await call('POST', '/api/queue', { storeId: 'kalaniketan', kind: 'video', note: 'Silk saree for a wedding' }, ha);
  assert.equal(t.status, 201);
  assert.equal(t.body.token, sum0.next);
  assert.equal(t.body.ahead, sum0.waiting);
  assert.ok(t.body.wait >= sum0.waiting * sum0.avg && t.body.wait <= (sum0.waiting + 1) * sum0.avg + 1, 'wait is about one visit per person ahead: ' + JSON.stringify([t.body, sum0]));
  assert.equal((await call('POST', '/api/queue', { storeId: 'kalaniketan' }, ha)).status, 409, 'one token per shop');
  const t2 = await call('POST', '/api/queue', { storeId: 'kalaniketan', kind: 'visit' }, hb);
  // a video call booked from a product page carries the item and size to the shop
  const item = (await call('GET', '/api/state')).body.products.find(p => p.store === 'raymond' && !p.hidden);
  const sizeKey = Object.keys(item.stock)[0];
  assert.equal((await call('POST', '/api/queue', { storeId: 'raymond', kind: 'video', productId: 'p8' }, hb)).status, 400, 'item must be from that shop');
  const ti = await call('POST', '/api/queue', { storeId: 'raymond', kind: 'video', productId: item.id, size: sizeKey }, hb);
  assert.equal(ti.status, 201);
  assert.equal(ti.body.pid, item.id);
  assert.equal(ti.body.size, sizeKey);
  const rm = await call('POST', '/api/auth/merchant', { storeId: 'raymond', pin: '1234' });
  const rdesk = (await call('GET', '/api/state', null, { 'x-merchant-token': rm.body.token })).body.queue.desk;
  assert.ok(rdesk.list.some(x => x.id === ti.body.id && x.pid === item.id && x.size === sizeKey), 'the shop sees which item');
  assert.equal((await call('POST', `/api/queue/${ti.body.id}/leave`, {}, hb)).status, 200);
  assert.equal(t2.body.ahead, t.body.ahead + 1);

  // the shop sees names and notes; shoppers only see their own tokens
  let st = (await call('GET', '/api/state', null, hm)).body;
  assert.ok(st.queue.desk.list.some(x => x.id === t.body.id && x.who === 'Queuer' && x.note === 'Silk saree for a wedding'));
  assert.equal((await call('GET', '/api/state', null, hb)).body.queue.mine.filter(x => x.store === 'kalaniketan').length, 1);

  // running late: let the next person go first; only once
  assert.equal((await call('POST', `/api/queue/${t.body.id}/late`, {}, ha)).status, 200);
  let mine = (await call('GET', '/api/state', null, ha)).body.queue.mine[0];
  assert.equal(mine.ahead, t.body.ahead + 1);
  assert.equal((await call('POST', `/api/queue/${t.body.id}/late`, {}, ha)).status, 409);

  // the shop calls tokens in order until ours comes up, then serves it
  for (let i = 0; i < 20; i++) {
    st = (await call('GET', '/api/state', null, hm)).body;
    for (const r of st.queue.desk.list.filter(x => ['called', 'serving'].includes(x.status))) {
      if (r.status === 'called') await call('PATCH', '/api/queue/' + r.id, { status: 'serving' }, hm);
      await call('PATCH', '/api/queue/' + r.id, { status: 'done' }, hm);
    }
    const nx = await call('POST', '/api/queue/next', {}, hm);
    if (nx.body.id === t.body.id) break;
  }
  mine = (await call('GET', '/api/state', null, ha)).body.queue.mine[0];
  assert.equal(mine.status, 'called');
  assert.equal((await call('PATCH', '/api/queue/' + t.body.id, { status: 'done' }, hm)).status, 409, 'serve before finishing');
  assert.equal((await call('PATCH', '/api/queue/' + t.body.id, { status: 'serving' }, hm)).status, 200);
  assert.equal((await call('PATCH', '/api/queue/' + t.body.id, { status: 'done' }, hm)).status, 200);

  // leaving, and a paused queue
  // the second shopper went first (we stepped back), so they were already served
  assert.equal((await call('GET', '/api/state', null, hb)).body.queue.mine.find(x => x.id === t2.body.id).status, 'done');
  const t3 = await call('POST', '/api/queue', { storeId: 'raymond' }, hb);
  assert.equal((await call('POST', `/api/queue/${t3.body.id}/leave`, {}, hb)).status, 200);
  assert.equal((await call('POST', `/api/queue/${t3.body.id}/leave`, {}, hb)).status, 409);
  await call('POST', '/api/queue/settings', { open: false }, hm);
  assert.equal((await call('POST', '/api/queue', { storeId: 'kalaniketan' }, hb)).status, 409);
  await call('POST', '/api/queue/settings', { open: true }, hm);
});
