// hometown threads API server: Express + SQLite + Server-Sent Events.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const os = require('os');
const express = require('express');
const QRCode = require('qrcode');
const { db, tx, seed, dayKey, hashPin, DATA_DIR } = require('./db');
const Intent = require('../public/intent.js');
const Pricing = require('../public/pricing.js');

const PORT = +process.env.PORT || 3000;
const HTTPS_PORT = +process.env.HTTPS_PORT || 3443;
const HTTPS_ON = process.env.HTTPS !== 'off' && !process.env.RENDER; // local https so phones can use camera/mic
const DEMO_RESET = process.env.DEMO_RESET !== 'off';
// Delivery speeds. Express = a rider picks up from the shop and rides straight to you; the time depends on distance.
const { SPEEDS, deliverMin } = Pricing;
// Works out the speed, fee and promised time for one shop's part of an order; throws if that speed can't reach.
function delivery(body, store, now) {
  const speed = Object.prototype.hasOwnProperty.call(SPEEDS, body.speed) ? body.speed : 'hour';
  const sp = SPEEDS[speed];
  if (store.km > sp.maxKm) throw new HttpError(409, `${store.name} is too far for home delivery (${store.km} km). Pick it up at the shop instead.`);
  let eta;
  if (speed === 'hour') eta = now + deliverMin(store.km) * 60000;
  else if (speed === 'pickup') eta = now + 15 * 60000;
  else {
    const h = parseInt(body.slot, 10), day = Math.min(6, Math.max(0, parseInt(body.day, 10) || 0)), t = new Date(now);
    t.setDate(t.getDate() + day); t.setHours(h, 0, 0, 0);
    if (!(h >= 9 && h <= 22) || t.getTime() < now + 30 * 60000) throw new HttpError(400, 'Pick a delivery time at least 30 minutes from now');
    eta = t.getTime();
  }
  return { speed, fee: sp.fee, eta, tryd: body.tryd && speed !== 'pickup' ? 1 : 0 };
}
const getStore = id => db.prepare('SELECT * FROM stores WHERE id = ?').get(id);

// ---------- signed session tokens ----------
const secretFile = path.join(DATA_DIR, 'secret.key');
const SECRET = process.env.SECRET || (fs.existsSync(secretFile)
  ? fs.readFileSync(secretFile, 'utf8')
  : (() => { const s = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(secretFile, s); return s; })());
const mac = b => crypto.createHmac('sha256', SECRET).update(b).digest('base64url');
function sign(payload, days = 30) {
  const b = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + days * 864e5 })).toString('base64url');
  return b + '.' + mac(b);
}
function verify(t, role) {
  if (!t || typeof t !== 'string') return null;
  const [b, s] = t.split('.');
  if (!b || !s) return null;
  const e = mac(b);
  if (s.length !== e.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(e))) return null;
  try { const p = JSON.parse(Buffer.from(b, 'base64url').toString()); return p.exp > Date.now() && p.role === role ? p : null; } catch { return null; }
}

// ---------- helpers ----------
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const J = s => { try { return JSON.parse(s); } catch { return null; } };
const prodOut = r => ({ id: r.id, g: r.g, name: r.name, type: r.type, cats: J(r.cats), fam: r.fam, col: r.col, price: r.price, store: r.store_id, stock: J(r.stock), rating: r.rating, rc: r.rc, fab: r.fab, hidden: !!r.hidden, img: r.img || null });
const orderOut = r => (r.speed === 'flash' && (r.speed = 'hour'), { id: r.id, type: r.type, pid: r.product_id, size: r.size, store: r.store_id, cid: r.customer_id, who: r.customer_name, status: r.status, hold: r.hold_days, qty: r.qty || 1, pay: r.pay, total: r.total, speed: r.speed || (r.type === 'order' ? 'hour' : null), eta: r.eta || null, tryd: !!r.tryd, fee: r.fee || 0, tip: r.tip || 0, discount: r.discount || 0, donate: r.donate || 0, coupon: r.coupon || null, note: r.note || null, grp: r.grp || r.id, ts: r.created_at, hist: J(r.history) , sim: !!r.sim, arrive: r.arrive || null, dest: r.dest || null});
const storeOut = r => ({ id: r.id, name: r.name, area: r.area, km: r.km, rating: r.rating, rev: r.rev, col: r.col, tag: r.tag, hrs: r.hrs, x: r.x, y: r.y, views: r.views, base: r.base_sales, week: J(r.week), address: r.address, lat: r.lat, lng: r.lng, img: r.img || null });
const getProduct = id => db.prepare('SELECT * FROM products WHERE id = ?').get(id);
const str = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max ? v.trim() : null;

const FLOW = {
  reserve: { new: ['held', 'cancel'], held: ['done', 'cancel'] },
  order: { new: ['packed', 'cancel'], packed: ['out'], out: ['done'] }
};
const RESTOCK = ['cancel', 'expired'];

// ---------- live updates (Server-Sent Events) ----------
// Every open page keeps one stream. Pages that sign in get a one-time ticket so the
// server knows who is listening (needed to ring the right store or shopper).
const clients = new Set();   // { res, cid, store }
const tickets = new Map();   // ticket -> { cid, store, exp }
function broadcast(reason) {
  const msg = `event: sync\ndata: ${JSON.stringify({ reason, t: Date.now() })}\n\n`;
  for (const c of clients) c.res.write(msg);
}
function sendTo(match, event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  let n = 0;
  for (const c of clients) if (match(c)) { c.res.write(msg); n++; }
  return n;
}
const storeOnline = id => [...clients].some(c => c.store === id);
setInterval(() => {
  for (const c of clients) c.res.write(': ping\n\n');
  const now = Date.now(); for (const [k, v] of tickets) if (v.exp < now) tickets.delete(k);
}, 25000);

// ---------- app ----------
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // correct https links when hosted behind a proxy (Render etc.)
app.use(express.json({ limit: '64kb' }));
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  const h = req.get('authorization') || '';
  req.shopper = verify(h.replace(/^Bearer\s+/i, ''), 'shopper');
  // a token can outlive its account (for example after a demo reset)
  if (req.shopper && !db.prepare('SELECT 1 FROM shoppers WHERE id = ?').get(req.shopper.id)) req.shopper = null;
  req.merchant = verify(req.get('x-merchant-token'), 'merchant');
  if (req.merchant && !db.prepare('SELECT 1 FROM stores WHERE id = ?').get(req.merchant.store)) req.merchant = null;
  next();
});
app.use(express.static(path.join(__dirname, '..', 'public'), {
  extensions: ['html'],
  // always check for a newer page/script so phones never get stuck on an old version
  setHeaders: (res, file) => { if (/\.(html|js|webmanifest)$/.test(file)) res.set('Cache-Control', 'no-cache'); }
}));

// Photos that shops upload (product pictures, new-arrival posts)
const UPLOADS = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });
app.use('/uploads', express.static(UPLOADS, { maxAge: '7d', fallthrough: false }));
const imgKind = b => b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'jpg'
  : b.length > 12 && b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'png'
  : b.length > 12 && b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP' ? 'webp' : null;
const okImg = v => typeof v === 'string' && (/^\/uploads\/[a-f0-9]{24}\.(jpg|png|webp)$/.test(v) || /^\/img\/products\/[\w-]{1,20}\.jpg$/.test(v));

// Shop owners have their own address, like a seller centre
app.get(['/business', '/business/'], (req, res) => { res.set('Cache-Control', 'no-cache'); res.sendFile(path.join(__dirname, '..', 'public', 'index.html')); });

// 3D library for the product and map views, served from the installed package (works offline)
app.use('/vendor/leaflet', express.static(path.join(__dirname, '..', 'node_modules', 'leaflet', 'dist'), { maxAge: '1d' }));
app.get('/vendor/three.module.min.js', (req, res) => res.type('js').set('Cache-Control', 'public, max-age=86400').sendFile(path.join(__dirname, '..', 'node_modules', 'three', 'build', 'three.module.min.js')));

const route = fn => (req, res) => {
  try { const out = fn(req, res); if (out !== undefined) res.json(out); }
  catch (e) {
    if (e instanceof HttpError) return res.status(e.status).json({ error: e.message });
    console.error(e); res.status(500).json({ error: 'Something went wrong on the server' });
  }
};
const needShopper = req => { if (!req.shopper) throw new HttpError(401, 'Please sign in to continue'); return req.shopper; };
const needMerchant = req => { if (!req.merchant) throw new HttpError(401, 'Store sign-in required'); return req.merchant; };

// ---------- open on a phone: links + QR code ----------
function lanLinks() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (/vEthernet|WSL|VirtualBox|VMware|Hyper-V|docker|Loopback|Bluetooth/i.test(name)) continue;
    for (const n of list || []) {
      if (n.family !== 'IPv4' || n.internal || n.address.startsWith('169.254.')) continue;
      const hotspot = /Local Area Connection\*/i.test(name) || n.address.startsWith('192.168.137.');
      const label = hotspot ? 'Laptop hotspot' : /wi-?fi|wlan|wireless/i.test(name) ? 'Wi-Fi' : name, rank = hotspot ? 2 : /wi-?fi|wlan|wireless/i.test(name) ? 0 : 1;
      if (HTTPS_ON) out.push({ name: label + ' \u00b7 secure (calls work)', url: `https://${n.address}:${HTTPS_PORT}/#app`, rank });
      out.push({ name: label + (HTTPS_ON ? ' \u00b7 simple (no calls)' : ''), url: `http://${n.address}:${PORT}/#app`, rank: rank + 0.5 });
    }
  }
  return out.sort((a, b) => a.rank - b.rank).map(({ name, url }) => ({ name, url }));
}
function lanIPs() {
  return Object.entries(os.networkInterfaces()).flatMap(([, l]) => l || []).filter(n => n.family === 'IPv4' && !n.address.startsWith('169.254.')).map(n => n.address);
}
app.get('/api/connect', route(req => {
  const host = req.get('host') || '';
  const local = /^(localhost|127\.|\[::1\])/i.test(host) || lanIPs().includes(host.split(':')[0]);
  const links = [];
  if (process.env.PUBLIC_URL) links.push({ name: 'Online link', url: process.env.PUBLIC_URL.replace(/\/+$/, '') + '/#app' });
  if (local) links.push(...lanLinks());
  else if (!process.env.PUBLIC_URL) links.push({ name: 'This site', url: `${req.protocol}://${host}/#app` });
  return { links, local };
}));
app.get('/api/qr.svg', async (req, res) => {
  const text = String(req.query.text || '');
  if (!/^https?:\/\/[^\s]{1,300}$/.test(text)) return res.status(400).json({ error: 'Give a web link' });
  try {
    const svg = await QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#1d1418', light: '#ffffff' } });
    res.type('image/svg+xml').set('Cache-Control', 'public, max-age=300').send(svg);
  } catch (e) { res.status(500).json({ error: 'Could not make the QR code' }); }
});

app.get('/api/health', route(() => ({ ok: true, time: Date.now() })));

// Auth
app.post('/api/auth/shopper', route(req => {
  const name = str(req.body && req.body.name, 30);
  if (!name) throw new HttpError(400, 'Please enter your first name');
  const id = 'c_' + crypto.randomBytes(8).toString('hex');
  db.prepare('INSERT INTO shoppers (id, name, created_at) VALUES (?, ?, ?)').run(id, name, Date.now());
  return { token: sign({ role: 'shopper', id, name }), shopper: { id, name } };
}));
app.post('/api/auth/merchant', route(req => {
  const { storeId, pin } = req.body || {};
  const s = db.prepare('SELECT * FROM stores WHERE id = ?').get(String(storeId || ''));
  const ok = s && typeof pin === 'string' && crypto.timingSafeEqual(Buffer.from(hashPin(pin, s.pin_salt), 'hex'), Buffer.from(s.pin_hash, 'hex'));
  if (!ok) throw new HttpError(401, 'Wrong store or PIN');
  return { token: sign({ role: 'merchant', store: s.id }, 7), store: s.id };
}));

// One call that gives a client everything it may see
app.get('/api/state', route(req => {
  const cid = req.shopper ? req.shopper.id : '';
  const sid = req.merchant ? req.merchant.store : '';
  const stores = db.prepare('SELECT * FROM stores ORDER BY km').all().map(storeOut);
  const products = db.prepare('SELECT * FROM products ORDER BY created_at DESC').all().map(r => sid && r.store_id === sid ? { ...prodOut(r), cost: r.cost } : prodOut(r));
  const posts = db.prepare('SELECT * FROM posts ORDER BY ts DESC LIMIT 40').all().map(r => ({ id: r.id, store: r.store_id, img: r.img, text: r.text, pid: r.product_id, ts: r.ts }));
  const orders = db.prepare(`SELECT o.*, c.name AS customer_name FROM orders o JOIN shoppers c ON c.id = o.customer_id
    WHERE o.customer_id = ? OR o.store_id = ? ORDER BY o.created_at DESC`).all(cid, sid).map(orderOut);
  const msgs = db.prepare(`SELECT m.*, c.name AS customer_name FROM messages m JOIN shoppers c ON c.id = m.customer_id
    WHERE m.customer_id = ? OR m.store_id = ? ORDER BY m.ts`).all(cid, sid)
    .map(m => ({ id: m.id, store: m.store_id, cid: m.customer_id, cname: m.customer_name, who: m.sender, text: m.text, ts: m.ts }));
  const searches = Object.fromEntries(db.prepare('SELECT term, count FROM searches ORDER BY count DESC LIMIT 20').all().map(r => [r.term, r.count]));
  const calls = sid ? db.prepare(`SELECT k.*, c.name AS customer_name FROM calls k JOIN shoppers c ON c.id = k.customer_id
    WHERE k.store_id = ? ORDER BY k.created_at DESC LIMIT 30`).all(sid).map(callOut) : [];
  const reviews = db.prepare(`SELECT r.*, c.name AS customer_name FROM reviews r JOIN shoppers c ON c.id = r.customer_id ORDER BY r.ts DESC LIMIT 300`).all()
    .map(r => ({ id: r.id, oid: r.order_id, pid: r.product_id, store: r.store_id, cid: r.customer_id, who: r.customer_name, rating: r.rating, text: r.text, ts: r.ts, sample: r.customer_id.startsWith('seed-') }));
  let shopper = null;
  if (req.shopper) {
    const row = db.prepare('SELECT plus_until FROM shoppers WHERE id = ?').get(req.shopper.id) || {};
    const plusUntil = row.plus_until && row.plus_until > Date.now() ? row.plus_until : null;
    const firstOrder = !db.prepare("SELECT 1 FROM orders WHERE customer_id = ? AND type = 'order' AND status != 'cancel' LIMIT 1").get(req.shopper.id);
    shopper = { id: req.shopper.id, name: req.shopper.name, plusUntil, firstOrder };
  }
  return { stores, products, orders, msgs, searches, calls, reviews, posts, queue: queueState(cid, sid), me: { shopper, store: sid || null, sim: sid ? simOut(sid) : null } };
}));

// Search (server side) and the AI style assistant
function search(q, opt = {}) {
  const r = Intent.parseQ(q);
  const stores = Object.fromEntries(db.prepare('SELECT id, name, km FROM stores').all().map(s => [s.id, s]));
  let list = db.prepare('SELECT * FROM products WHERE hidden = 0').all().map(prodOut)
    .filter(p => Intent.matches(p, r, opt, stores[p.store] && stores[p.store].name))
    .filter(p => Object.values(p.stock).some(n => n > 0))
    .sort((a, b) => (stores[a.store].km - stores[b.store].km) || a.price - b.price);
  return { r, list, stores };
}
app.get('/api/search', route(req => {
  const { r, list } = search(String(req.query.q || '').slice(0, 120));
  return { intent: Intent.intentChips(r), products: list };
}));
app.post('/api/assistant', route(req => {
  const q = str(req.body && req.body.q, 200);
  if (!q) throw new HttpError(400, 'Ask me something');
  let { r, list } = search(q), relaxed = false;
  if (!list.length && r.size) { list = search(q, { ignoreSize: true }).list; relaxed = list.length > 0; }
  const ns = new Set(list.map(x => x.store)).size;
  const text = list.length
    ? (relaxed ? `Nothing in size ${r.size} right now, but these are close matches in other sizes:` : `Found ${list.length} match${list.length > 1 ? 'es' : ''} at ${ns} store${ns > 1 ? 's' : ''} near you — closest first:`)
    : 'I couldn’t find that in stock nearby right now. Try a different colour or budget — or ask a store directly.';
  logSearch(q);
  broadcast('search');
  return { text, chips: Intent.intentChips(r), items: list.slice(0, 4).map(p => p.id), size: r.size };
}));
function logSearch(q) {
  const t = String(q).trim().toLowerCase().slice(0, 60);
  if (t) db.prepare('INSERT INTO searches (term, count) VALUES (?, 1) ON CONFLICT(term) DO UPDATE SET count = count + 1').run(t);
}
app.post('/api/searches', route(req => {
  const q = str(req.body && req.body.q, 120);
  if (q) { logSearch(q); broadcast('search'); }
  return { ok: true };
}));
app.post('/api/products/:id/view', route(req => {
  const p = getProduct(req.params.id);
  if (!p) throw new HttpError(404, 'Product not found');
  db.prepare('UPDATE stores SET views = views + 1 WHERE id = ?').run(p.store_id);
  broadcast('view');
  return { ok: true };
}));

// Orders and reservations
app.post('/api/orders', route((req, res) => {
  const me = needShopper(req);
  const { type, productId, size } = req.body || {};
  if (!['reserve', 'order'].includes(type)) throw new HttpError(400, 'Unknown order type');
  const hold = type === 'reserve' ? Math.min(3, Math.max(1, parseInt(req.body.hold, 10) || 1)) : null;
  const pay = type === 'order' ? (['upi', 'card', 'cod'].includes(req.body.pay) ? req.body.pay : 'upi') : null;
  const out = tx(() => {
    const p = getProduct(String(productId || ''));
    if (!p || p.hidden) throw new HttpError(404, 'This product is no longer listed');
    const stock = J(p.stock);
    if (!Object.prototype.hasOwnProperty.call(stock, size)) throw new HttpError(400, 'Pick a size first');
    if (!(stock[size] > 0)) throw new HttpError(409, 'Just sold out in this size — try another size or store');
    stock[size] -= 1;  // lock one unit for this shopper
    db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(JSON.stringify(stock), p.id);
    const last = db.prepare("SELECT MAX(CAST(SUBSTR(id, 3) AS INTEGER)) AS n FROM orders").get().n || 12340;
    const id = 'HT' + (last + 1), now = Date.now();
    const d = type === 'order' ? delivery(req.body, getStore(p.store_id), now) : { speed: null, fee: 0, eta: null, tryd: 0 };
    const total = p.price + d.fee;
    db.prepare('INSERT INTO orders (id,type,product_id,size,store_id,customer_id,status,hold_days,pay,total,created_at,history,speed,eta,tryd,fee) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, type, p.id, size, p.store_id, me.id, 'new', hold, pay, total, now, JSON.stringify([['new', now]]), d.speed, d.eta, d.tryd, d.fee);
    return { id, store: p.store_id };
  });
  broadcast('order');
  res.status(201);
  return out;
}));
// Checkout a whole cart: every line is checked and stock-locked in one transaction.
const nextOrderId = () => 'HT' + ((db.prepare("SELECT MAX(CAST(SUBSTR(id, 3) AS INTEGER)) AS n FROM orders").get().n || 12340) + 1);
const isPlus = id => { const r = db.prepare('SELECT plus_until FROM shoppers WHERE id = ?').get(id); return !!(r && r.plus_until > Date.now()); };
const isFirst = id => !db.prepare("SELECT 1 FROM orders WHERE customer_id = ? AND type = 'order' AND status != 'cancel' LIMIT 1").get(id);
app.post('/api/checkout', route((req, res) => {
  const me = needShopper(req);
  const body = req.body || {};
  const items = Array.isArray(body.items) ? body.items.slice(0, 30) : [];
  if (!items.length) throw new HttpError(400, 'Your cart is empty');
  const pay = ['upi', 'card', 'cod'].includes(body.pay) ? body.pay : 'upi';
  const note = str(body.note, 160);
  const out = tx(() => {
    const now = Date.now(), lines = [];
    for (const it of items) {
      const qty = Math.min(10, Math.max(1, parseInt(it.qty, 10) || 1));
      const p = getProduct(String(it.productId || ''));
      if (!p || p.hidden) throw new HttpError(404, 'An item in your cart is no longer listed');
      const stock = J(p.stock);
      if (!Object.prototype.hasOwnProperty.call(stock, it.size)) throw new HttpError(400, `Pick a size for ${p.name}`);
      if (stock[it.size] < qty) throw new HttpError(409, `Only ${stock[it.size]} left of ${p.name} in ${it.size}. Update your cart.`);
      stock[it.size] -= qty;
      db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(JSON.stringify(stock), p.id);
      lines.push({ p, size: it.size, qty, price: p.price, store: p.store_id, d: delivery(body, getStore(p.store_id), now) });
    }
    const plus = isPlus(me.id);
    const b = Pricing.bill({ lines, speed: lines[0].d.speed, coupon: body.coupon, tip: body.tip, donate: body.donate, plus, firstOrder: isFirst(me.id), tryd: lines[0].d.tryd });
    if (body.coupon && b.couponError) throw new HttpError(409, `${String(body.coupon).toUpperCase()}: ${b.couponError}`);
    // split the discount across lines by value; tip and donation sit on the first line
    let left = b.discount; const feeDone = new Set(), ids = [];
    const grp = nextOrderId();
    lines.forEach((l, i) => {
      const val = l.price * l.qty;
      const disc = i === lines.length - 1 ? left : Math.min(left, Math.round(b.discount * val / b.sub));
      left -= disc;
      const fee = feeDone.has(l.store) || plus ? 0 : l.d.fee; feeDone.add(l.store);
      const extra = i === 0 ? b.tip + b.donate : 0;
      const id = i === 0 ? grp : nextOrderId();
      db.prepare('INSERT INTO orders (id,type,product_id,size,store_id,customer_id,status,hold_days,pay,total,created_at,history,qty,speed,eta,tryd,fee,tip,discount,donate,coupon,note,grp) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, 'order', l.p.id, l.size, l.store, me.id, 'new', null, pay, val + fee - disc + extra, now, JSON.stringify([['new', now]]), l.qty, l.d.speed, l.d.eta, l.d.tryd, fee,
          i === 0 ? b.tip : 0, disc, i === 0 ? b.donate : 0, b.coupon, note, grp);
      ids.push(id);
    });
    return { ids, total: b.total };
  });
  broadcast('order');
  res.status(201);
  return out;
}));

app.post('/api/uploads', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '3mb' }), route((req, res) => {
  needMerchant(req);
  const b = Buffer.isBuffer(req.body) ? req.body : null;
  const kind = b && imgKind(b);
  if (!kind) throw new HttpError(400, 'Upload a JPG, PNG or WebP photo');
  const name = crypto.randomBytes(12).toString('hex') + '.' + kind;
  fs.writeFileSync(path.join(UPLOADS, name), b);
  res.status(201);
  return { url: '/uploads/' + name };
}));

// New-arrival posts from shops (shown to shoppers on the home page)
app.post('/api/posts', route((req, res) => {
  const m = needMerchant(req);
  const b = req.body || {};
  if (!okImg(b.img)) throw new HttpError(400, 'Add a photo first');
  const text = str(b.text, 200);
  const pid = b.productId ? String(b.productId) : null;
  if (pid) { const p = getProduct(pid); if (!p || p.store_id !== m.store) throw new HttpError(404, 'Product not found in your store'); }
  db.prepare('INSERT INTO posts (store_id, img, text, product_id, ts) VALUES (?,?,?,?,?)').run(m.store, b.img, text, pid, Date.now());
  broadcast('post');
  res.status(201);
  return { ok: true };
}));
app.delete('/api/posts/:id', route(req => {
  const m = needMerchant(req);
  const r = db.prepare('DELETE FROM posts WHERE id = ? AND store_id = ?').run(+req.params.id, m.store);
  if (!r.changes) throw new HttpError(404, 'Post not found');
  broadcast('post');
  return { ok: true };
}));

// Membership (prototype: a free 30-day trial, no payment)
app.post('/api/plus', route(req => {
  const me = needShopper(req);
  const until = req.body && req.body.join === false ? null : Date.now() + Pricing.PLUS.days * 864e5;
  db.prepare('UPDATE shoppers SET plus_until = ? WHERE id = ?').run(until, me.id);
  return { plusUntil: until };
}));

// Reviews: only for your own completed orders, one per order
app.post('/api/reviews', route((req, res) => {
  const me = needShopper(req);
  const b = req.body || {};
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(String(b.orderId || ''));
  if (!o || o.customer_id !== me.id) throw new HttpError(404, 'Order not found');
  if (o.status !== 'done') throw new HttpError(409, 'You can review once the order is completed');
  const rating = parseInt(b.rating, 10);
  if (!(rating >= 1 && rating <= 5)) throw new HttpError(400, 'Pick 1 to 5 stars');
  const text = typeof b.text === 'string' ? b.text.trim().slice(0, 500) : '';
  if (db.prepare('SELECT 1 FROM reviews WHERE order_id = ?').get(o.id)) throw new HttpError(409, 'You already reviewed this order');
  db.prepare('INSERT INTO reviews (order_id, product_id, store_id, customer_id, rating, text, ts) VALUES (?,?,?,?,?,?,?)').run(o.id, o.product_id, o.store_id, me.id, rating, text || null, Date.now());
  broadcast('review');
  res.status(201);
  return { ok: true };
}));

app.patch('/api/orders/:id', route(req => {
  const m = needMerchant(req);
  const status = String((req.body && req.body.status) || '');
  tx(() => {
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
    if (!o || o.store_id !== m.store) throw new HttpError(404, 'Order not found for your store');
    const allowed = (FLOW[o.type][o.status] || []);
    if (!allowed.includes(status)) throw new HttpError(409, `Can’t move this order from “${o.status}” to “${status}”`);
    if (RESTOCK.includes(status)) restock(o);
    const hist = J(o.history); hist.push([status, Date.now()]);
    db.prepare('UPDATE orders SET status = ?, history = ? WHERE id = ?').run(status, JSON.stringify(hist), o.id);
  });
  broadcast('status');
  return { ok: true };
}));
function restock(o) {
  const p = getProduct(o.product_id);
  if (!p) return;
  const stock = J(p.stock); stock[o.size] = (stock[o.size] || 0) + (o.qty || 1);
  db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(JSON.stringify(stock), p.id);
}
// Reservation timer: holds that run past their window go back on the shelf.
function expireHolds() {
  const now = Date.now(); let n = 0;
  tx(() => {
    for (const o of db.prepare("SELECT * FROM orders WHERE type = 'reserve' AND status IN ('new','held')").all()) {
      if (now > o.created_at + (o.hold_days || 1) * 864e5) {
        restock(o);
        const hist = J(o.history); hist.push(['expired', now]);
        db.prepare("UPDATE orders SET status = 'expired', history = ? WHERE id = ?").run(JSON.stringify(hist), o.id); n++;
      }
    }
  });
  if (n) broadcast('expired');
}
setInterval(expireHolds, 60000);

// ---------- demo simulator ----------
// Sample shoppers place orders, and orders run by themselves (accept, pack, rider, deliver) so a demo moves on its own.
// Riders follow real road routes (public/routes.json, from OpenStreetMap). Turned off with DEMO_RESET=off.
const ROUTES = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'routes.json'), 'utf8')).r; } catch { return {}; } })();
const SIM = { stores: new Map(), all: false, orders: new Set(), queues: new Set() }; // stores: id -> { orders, auto, next }
const simOut = sid => { const c = SIM.stores.get(sid) || {}; return { orders: !!c.orders, auto: !!c.auto, all: SIM.all, enabled: DEMO_RESET }; };
const rideMs = (store, dest) => { const r = ROUTES[store + (dest ? '|' + dest : '')]; return Math.round(Math.min(110, Math.max(40, (r ? r.km : 2) * 14)) * 1000); };
const pick = a => a[Math.floor(Math.random() * a.length)];
function simOrder(storeId, now) {
  const store = getStore(storeId);
  const buyers = db.prepare("SELECT id FROM shoppers WHERE id LIKE 'seed-%'").all().map(r => r.id);
  if (!store || !buyers.length) return false;
  const prods = db.prepare('SELECT * FROM products WHERE store_id = ? AND hidden = 0').all(storeId).filter(p => Object.values(J(p.stock)).reduce((a, v) => a + v, 0) >= 2);
  if (!prods.length) return false;
  const p = pick(prods), stock = J(p.stock), size = pick(Object.keys(stock).filter(z => stock[z] > 0));
  const speed = store.km <= SPEEDS.hour.maxKm ? pick(['hour', 'hour', 'hour', 'pickup']) : 'pickup';
  const d = delivery({ speed, tryd: Math.random() < 0.3 }, store, now);
  const dests = Object.keys(ROUTES).filter(k => k.startsWith(storeId + '|')).map(k => k.split('|')[1]);
  stock[size] -= 1;
  db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(JSON.stringify(stock), p.id);
  db.prepare('INSERT INTO orders (id,type,product_id,size,store_id,customer_id,status,hold_days,pay,total,created_at,history,qty,speed,eta,tryd,fee,sim,dest) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)')
    .run(nextOrderId(), 'order', p.id, size, storeId, pick(buyers), 'new', null, pick(['upi', 'upi', 'card', 'cod']), p.price + d.fee, now, JSON.stringify([['new', now]]), 1, d.speed, d.eta, d.tryd, d.fee, speed === 'pickup' ? null : (dests.length ? pick(dests) : null));
  return true;
}
function simAdvance(now) {
  let n = 0;
  const auto = new Set([...SIM.stores].filter(([, c]) => c.auto).map(([k]) => k));
  if (!SIM.all && !auto.size && !SIM.orders.size) return 0;
  for (const o of db.prepare("SELECT * FROM orders WHERE status IN ('new','packed','out')").all()) {
    if (!(SIM.all || auto.has(o.store_id) || SIM.orders.has(o.id))) continue;
    if (o.type === 'reserve') continue; // reservations wait for the shopper to visit
    if (o.speed === 'slot' && o.eta - now > 30 * 60000) continue; // scheduled for later
    const hist = J(o.history), last = hist[hist.length - 1][1];
    let to = null, arrive = o.arrive;
    if (o.status === 'new' && now - last >= 5000) to = 'packed';
    else if (o.status === 'packed' && now - last >= 6000) { to = 'out'; arrive = now + (o.speed === 'pickup' ? 5000 : rideMs(o.store_id, o.dest)); }
    else if (o.status === 'out' && !o.arrive) { db.prepare('UPDATE orders SET arrive = ? WHERE id = ?').run(last + rideMs(o.store_id, o.dest), o.id); n++; continue; }
    else if (o.status === 'out' && now >= o.arrive) to = 'done';
    if (!to) continue;
    hist.push([to, now]);
    db.prepare('UPDATE orders SET status = ?, history = ?, arrive = ? WHERE id = ?').run(to, JSON.stringify(hist), arrive ?? null, o.id);
    if (to === 'done') SIM.orders.delete(o.id);
    n++;
  }
  return n;
}
function simTick(now = Date.now()) {
  let n = 0;
  for (const [sid, c] of SIM.stores) if (c.orders && now >= (c.next || 0)) { if (simOrder(sid, now)) n++; c.next = now + 20000 + Math.random() * 20000; }
  n += simAdvance(now);
  n += simQueue(now);
  if (n) broadcast('sim');
  return n;
}
setInterval(() => { try { simTick(); } catch (e) { console.error('simulator:', e.message); } }, 2000).unref();
app.post('/api/sim', route(req => {
  const m = needMerchant(req);
  if (!DEMO_RESET) throw new HttpError(403, 'The simulator is turned off on this server');
  const b = req.body || {}, c = SIM.stores.get(m.store) || {};
  if (b.orders !== undefined) { c.orders = !!b.orders; c.next = Date.now() + 2500; }
  if (b.auto !== undefined) c.auto = !!b.auto;
  if (b.all !== undefined) SIM.all = !!b.all;
  SIM.stores.set(m.store, c);
  broadcast('sim');
  return simOut(m.store);
}));
// A shopper can fast-forward their own order in the demo, to watch the rider arrive.
app.post('/api/orders/:id/demo-run', route(req => {
  const me = needShopper(req);
  if (!DEMO_RESET) throw new HttpError(403, 'The simulator is turned off on this server');
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!o || o.customer_id !== me.id) throw new HttpError(404, 'Order not found');
  if (o.type !== 'order' || !['new', 'packed', 'out'].includes(o.status)) throw new HttpError(409, 'This order is not on its way');
  SIM.orders.add(o.id);
  return { ok: true };
}));


// ---------- shop queue (a virtual waiting list) ----------
// A shopper takes a token for a shop, either to visit in person or to be shown things on a video call.
// Their place, the token being served and the expected wait update live. The shop calls the next token.
const Q_ACTIVE = ['waiting', 'called', 'serving'];
const qName = id => { const r = db.prepare('SELECT name FROM shoppers WHERE id = ?').get(id); return r ? r.name : 'Shopper'; };
// minutes a shop spends per customer: the median of today's last 8 visits, else the shop's own setting
function qAvg(store, rows) {
  const t = rows.filter(r => r.status === 'done' && r.served_at && r.done_at && r.done_at - r.served_at >= 90000).slice(-8).map(r => (r.done_at - r.served_at) / 60000).sort((a, b) => a - b);   // visits under 90 s are demo fast-forwards
  if (t.length < 3) return store.q_min;
  return Math.max(2, Math.min(30, Math.round(t[Math.floor(t.length / 2)])));
}
function qView(storeId, now = Date.now()) {
  const store = getStore(storeId);
  if (!store) return null;
  const rows = db.prepare('SELECT * FROM queue WHERE store_id = ? AND day = ? ORDER BY pos').all(storeId, dayKey(now));
  const avg = qAvg(store, rows), desks = Math.max(1, store.q_desks);
  const busy = rows.filter(r => r.status === 'serving' || r.status === 'called');
  const waiting = rows.filter(r => r.status === 'waiting');
  // Each desk is free after the person there finishes (or now, if nobody is there). Waiting shoppers take
  // the desk that frees up first, in queue order, and each visit takes about `avg` minutes.
  const desk = busy.map(r => Math.max(1, avg - (now - (r.served_at || r.called_at || now)) / 60000)).sort((a, b) => a - b).slice(0, desks);
  while (desk.length < desks) desk.unshift(0);
  const waits = waiting.map(() => { desk.sort((a, b) => a - b); const w = desk[0]; desk[0] += avg; return Math.round(w); });
  const est = i => i < waits.length ? waits[i] : (() => { const d = [...desk].sort((a, b) => a - b); return Math.round(d[0]); })();
  return { store, rows, avg, desks, busy, waiting, est,
    summary: { store: storeId, open: !!store.q_open, avg, qmin: store.q_min, desks, waiting: waiting.length,
      serving: busy.map(r => r.token), next: (rows.reduce((a, r) => Math.max(a, r.token), 0)) + 1,
      wait: est(waiting.length), served: rows.filter(r => r.status === 'done').length } };
}
const qOut = (r, V, mine) => {
  const i = V.waiting.findIndex(w => w.id === r.id);
  return { id: r.id, store: r.store_id, token: r.token, kind: r.kind, note: r.note, pid: r.product_id || null, size: r.size || null, status: r.status, late: !!r.late, ts: r.created_at,
    called: r.called_at || null, served: r.served_at || null, done: r.done_at || null,
    ahead: i >= 0 ? i : null, wait: i >= 0 ? V.est(i) : null, ...(mine ? {} : { cid: r.customer_id, who: qName(r.customer_id), sample: r.customer_id.startsWith('seed-') }) };
};
function queueState(cid, sid, now = Date.now()) {
  const day = dayKey(now), summary = [], mine = [];
  let desk = null;
  for (const s of db.prepare('SELECT id FROM stores').all()) {
    const V = qView(s.id, now);
    summary.push(V.summary);
    if (cid) V.rows.filter(r => r.customer_id === cid).forEach(r => mine.push(qOut(r, V, true)));
    if (sid === s.id) desk = { ...V.summary, list: V.rows.map(r => qOut(r, V, false)) };
  }
  return { summary, mine: mine.sort((a, b) => b.ts - a.ts), desk, day };
}
app.post('/api/queue', route((req, res) => {
  const me = needShopper(req);
  const b = req.body || {};
  const store = getStore(String(b.storeId || ''));
  if (!store) throw new HttpError(404, 'Store not found');
  if (!store.q_open) throw new HttpError(409, `${store.name} has paused its queue for now. Try again a little later.`);
  const kind = b.kind === 'video' ? 'video' : 'visit';
  const note = typeof b.note === 'string' && b.note.trim() ? b.note.trim().slice(0, 80) : null;
  // optional: the item the shopper wants to see, so the shop can have it ready
  let pid = null, size = null;
  if (b.productId) {
    const p = getProduct(String(b.productId));
    if (!p || p.hidden || p.store_id !== store.id) throw new HttpError(400, 'That item isn’t sold at this shop');
    pid = p.id;
    if (typeof b.size === 'string' && Object.prototype.hasOwnProperty.call(J(p.stock) || {}, b.size)) size = b.size;
  }
  const now = Date.now(), day = dayKey(now);
  let id;
  tx(() => {
    const act = db.prepare(`SELECT store_id FROM queue WHERE customer_id = ? AND day = ? AND status IN ('waiting','called','serving')`).all(me.id, day);
    if (act.some(r => r.store_id === store.id)) throw new HttpError(409, `You already have a token at ${store.name}`);
    if (act.length >= 2) throw new HttpError(409, 'You can wait in at most 2 shop queues at a time. Leave one first.');
    const top = db.prepare('SELECT MAX(token) AS t, MAX(pos) AS p FROM queue WHERE store_id = ? AND day = ?').get(store.id, day);
    const token = (top.t || 0) + 1;
    id = db.prepare('INSERT INTO queue (store_id,customer_id,day,token,pos,kind,note,status,created_at,product_id,size) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(store.id, me.id, day, token, Math.max(token, Math.floor(top.p || 0) + 1), kind, note, 'waiting', now, pid, size).lastInsertRowid;
  });
  broadcast('queue');
  res.status(201);
  const V = qView(store.id);
  return qOut(db.prepare('SELECT * FROM queue WHERE id = ?').get(id), V, true);
}));
const ownEntry = (req, cid) => {
  const r = db.prepare('SELECT * FROM queue WHERE id = ?').get(+req.params.id || 0);
  if (!r || (cid && r.customer_id !== cid)) throw new HttpError(404, 'Token not found');
  return r;
};
app.post('/api/queue/:id/leave', route(req => {
  const me = needShopper(req);
  const r = ownEntry(req, me.id);
  if (!Q_ACTIVE.includes(r.status)) throw new HttpError(409, 'This token is already closed');
  db.prepare("UPDATE queue SET status = 'left', done_at = ? WHERE id = ?").run(Date.now(), r.id);
  broadcast('queue');
  return { ok: true };
}));
// Running late: let the next two people go first (once per token).
app.post('/api/queue/:id/late', route(req => {
  const me = needShopper(req);
  const r = ownEntry(req, me.id);
  if (r.status !== 'waiting') throw new HttpError(409, 'You can only step back while you are waiting');
  if (r.late) throw new HttpError(409, 'You have already stepped back once with this token');
  const behind = db.prepare("SELECT pos FROM queue WHERE store_id = ? AND day = ? AND status = 'waiting' AND pos > ? ORDER BY pos LIMIT 3").all(r.store_id, r.day, r.pos);
  if (!behind.length) throw new HttpError(409, 'Nobody is behind you, so your place stays the same');
  const k = Math.min(2, behind.length) - 1;
  const pos = behind[k + 1] ? (behind[k].pos + behind[k + 1].pos) / 2 : behind[k].pos + 1;
  db.prepare('UPDATE queue SET pos = ?, late = 1 WHERE id = ?').run(pos, r.id);
  broadcast('queue');
  return { ok: true, moved: k + 1 };
}));
const QFLOW = { waiting: ['called', 'noshow'], called: ['serving', 'noshow', 'waiting'], serving: ['done'] };
function qMove(r, status, now = Date.now()) {
  if (!(QFLOW[r.status] || []).includes(status)) throw new HttpError(409, `Can’t move token ${r.token} from “${r.status}” to “${status}”`);
  if (status === 'called') db.prepare("UPDATE queue SET status = 'called', called_at = ? WHERE id = ?").run(now, r.id);
  else if (status === 'serving') db.prepare("UPDATE queue SET status = 'serving', served_at = ? WHERE id = ?").run(now, r.id);
  else if (status === 'waiting') {   // put back: they'll be called again right after the next person
    const nx = db.prepare("SELECT pos FROM queue WHERE store_id = ? AND day = ? AND status = 'waiting' ORDER BY pos LIMIT 2").all(r.store_id, r.day);
    const pos = nx.length > 1 ? (nx[0].pos + nx[1].pos) / 2 : nx.length ? nx[0].pos + 1 : r.pos;
    db.prepare("UPDATE queue SET status = 'waiting', called_at = NULL, pos = ? WHERE id = ?").run(pos, r.id);
  } else db.prepare('UPDATE queue SET status = ?, done_at = ? WHERE id = ?').run(status, now, r.id);
}
function qCallNext(storeId, now = Date.now()) {
  const r = db.prepare("SELECT * FROM queue WHERE store_id = ? AND day = ? AND status = 'waiting' ORDER BY pos LIMIT 1").get(storeId, dayKey(now));
  if (!r) return null;
  qMove(r, 'called', now);
  sendTo(c => c.cid === r.customer_id, 'queue', { type: 'called', id: r.id, token: r.token, store: storeId, kind: r.kind });
  return r;
}
app.post('/api/queue/next', route(req => {
  const m = needMerchant(req);
  let r;
  tx(() => { r = qCallNext(m.store); });
  if (!r) throw new HttpError(409, 'Nobody is waiting');
  broadcast('queue');
  return { id: r.id, token: r.token, who: qName(r.customer_id), kind: r.kind };
}));
app.patch('/api/queue/:id', route(req => {
  const m = needMerchant(req);
  const r = ownEntry(req);
  if (r.store_id !== m.store) throw new HttpError(404, 'Token not found for your store');
  const status = String((req.body && req.body.status) || '');
  tx(() => qMove(r, status));
  if (status === 'called') sendTo(c => c.cid === r.customer_id, 'queue', { type: 'called', id: r.id, token: r.token, store: r.store_id, kind: r.kind });
  broadcast('queue');
  return { ok: true };
}));
app.post('/api/queue/settings', route(req => {
  const m = needMerchant(req);
  const b = req.body || {}, s = getStore(m.store);
  const open = b.open === undefined ? s.q_open : (b.open ? 1 : 0);
  const qmin = b.qmin === undefined ? s.q_min : Math.max(2, Math.min(30, parseInt(b.qmin, 10) || s.q_min));
  const desks = b.desks === undefined ? s.q_desks : Math.max(1, Math.min(6, parseInt(b.desks, 10) || s.q_desks));
  db.prepare('UPDATE stores SET q_open = ?, q_min = ?, q_desks = ? WHERE id = ?').run(open, qmin, desks, m.store);
  broadcast('queue');
  return { open: !!open, qmin, desks };
}));
// Demo: a shopper can make their shop's queue move on its own until their turn comes.
app.post('/api/queue/:id/demo-run', route(req => {
  const me = needShopper(req);
  if (!DEMO_RESET) throw new HttpError(403, 'The simulator is turned off on this server');
  const r = ownEntry(req, me.id);
  if (r.status !== 'waiting') throw new HttpError(409, 'This token is not waiting');
  SIM.queues.add(r.store_id);
  return { ok: true };
}));
// Simulator: sample walk-ins join, the shop calls the next token, serves and finishes. Demo time is fast.
function simQueue(now) {
  let n = 0;
  const day = dayKey(now);
  const auto = new Set([...SIM.stores].filter(([, c]) => c.auto).map(([k]) => k));
  const stores = new Set([...SIM.queues, ...auto, ...(SIM.all ? db.prepare('SELECT id FROM stores').all().map(r => r.id) : [])]);
  for (const sid of stores) {
    const V = qView(sid, now);
    for (const r of V.busy) {
      if (r.customer_id.startsWith('seed-') || r.status === 'serving') {
        if (r.status === 'called' && now - r.called_at >= 4000) { qMove(r, 'serving', now); n++; }
        else if (r.status === 'serving' && now - (r.served_at || now) >= 9000) { qMove(r, 'done', now); n++; }
      }
    }
    const busy = db.prepare("SELECT COUNT(*) AS c FROM queue WHERE store_id = ? AND day = ? AND status IN ('called','serving')").get(sid, day).c;
    if (busy < V.desks && V.waiting.length) { qCallNext(sid, now); n++; }
    if (SIM.queues.has(sid) && !db.prepare("SELECT 1 FROM queue WHERE store_id = ? AND day = ? AND status = 'waiting' AND customer_id NOT LIKE 'seed-%'").get(sid, day)) SIM.queues.delete(sid);
  }
  // walk-ins at shops whose sample shoppers are on
  for (const [sid, c] of SIM.stores) if (c.orders && now >= (c.qnext || 0)) {
    const store = getStore(sid);
    if (store && store.q_open) {
      const who = pick(db.prepare("SELECT id FROM shoppers WHERE id LIKE 'seed-%'").all().map(r => r.id));
      const top = db.prepare('SELECT MAX(token) AS t, MAX(pos) AS p FROM queue WHERE store_id = ? AND day = ?').get(sid, day);
      const t = (top.t || 0) + 1;
      db.prepare('INSERT INTO queue (store_id,customer_id,day,token,pos,kind,note,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(sid, who, day, t, Math.max(t, Math.floor(top.p || 0) + 1), Math.random() < 0.3 ? 'video' : 'visit', pick([null, null, 'Just browsing', 'Need a size exchange', 'Gift for my sister']), 'waiting', now);
      n++;
    }
    c.qnext = now + 25000 + Math.random() * 20000;
  }
  return n;
}

// Store inventory
function cleanProduct(b, partial) {
  const out = {};
  if (!partial || b.name !== undefined) { out.name = str(b.name, 80); if (!out.name) throw new HttpError(400, 'Product name is required (up to 80 characters)'); }
  if (!partial || b.type !== undefined) { if (!Intent.TN[b.type]) throw new HttpError(400, 'Unknown product type'); out.type = b.type; }
  if (!partial || b.col !== undefined) { if (!/^#[0-9a-f]{6}$/i.test(String(b.col))) throw new HttpError(400, 'Colour must look like #a33a5a'); out.col = b.col.toLowerCase(); out.fam = Intent.famOf(out.col); }
  if (!partial || b.price !== undefined) { const p = Math.round(+b.price); if (!(p >= 1 && p <= 500000)) throw new HttpError(400, 'Price must be between ₹1 and ₹5,00,000'); out.price = p; }
  if (!partial || b.cats !== undefined) {
    const c = Array.isArray(b.cats) ? b.cats.filter(x => ['women', 'men', 'kids', 'ethnic'].includes(x)) : [];
    if (!c.length) throw new HttpError(400, 'Pick a section'); out.cats = JSON.stringify([...new Set(c)]);
  }
  if (!partial || b.stock !== undefined) {
    const s = b.stock && typeof b.stock === 'object' ? b.stock : null;
    const keys = s ? Object.keys(s) : [];
    if (!keys.length || keys.length > 10 || keys.some(k => !/^[\w-]{1,8}$/.test(k) || !Number.isInteger(s[k]) || s[k] < 0 || s[k] > 999)) throw new HttpError(400, 'Stock must be whole numbers per size');
    out.stock = JSON.stringify(s);
  }
  if (b.hidden !== undefined) out.hidden = b.hidden ? 1 : 0;
  if (b.img !== undefined) { if (b.img !== null && !okImg(b.img)) throw new HttpError(400, 'Upload the photo again'); out.img = b.img; }
  if (b.cost !== undefined && b.cost !== null && b.cost !== '') { const c = Math.round(+b.cost); if (!(c >= 0 && c <= 500000)) throw new HttpError(400, 'Cost price must be between ₹0 and ₹5,00,000'); out.cost = c; }
  if (b.fab !== undefined) { out.fab = str(b.fab, 120) || 'New arrival'; }
  return out;
}
app.post('/api/products', route((req, res) => {
  const m = needMerchant(req);
  const p = cleanProduct(req.body || {}, false);
  const id = 'n' + crypto.randomBytes(5).toString('hex');
  db.prepare('INSERT INTO products (id,g,name,type,cats,fam,col,price,store_id,stock,rating,rc,fab,hidden,created_at,img,cost) VALUES (?,?,?,?,?,?,?,?,?,?,5,0,?,?,?,?,?)')
    .run(id, null, p.name, p.type, p.cats, p.fam, p.col, p.price, m.store, p.stock, p.fab || 'New arrival', p.hidden || 0, Date.now(), p.img || null, p.cost ?? null);
  broadcast('product');
  res.status(201);
  return { id };
}));
app.patch('/api/products/:id', route(req => {
  const m = needMerchant(req);
  const cur = getProduct(req.params.id);
  if (!cur || cur.store_id !== m.store) throw new HttpError(404, 'Product not found in your store');
  const p = cleanProduct(req.body || {}, true);
  const keys = Object.keys(p);
  if (keys.length) db.prepare(`UPDATE products SET ${keys.map(k => k + ' = ?').join(', ')} WHERE id = ?`).run(...keys.map(k => p[k]), cur.id);
  broadcast('product');
  return { ok: true };
}));

// Chat between shopper and store
app.post('/api/stores/:id/messages', route((req, res) => {
  const text = str(req.body && req.body.text, 500);
  if (!text) throw new HttpError(400, 'Type a message first');
  const store = db.prepare('SELECT id FROM stores WHERE id = ?').get(req.params.id);
  if (!store) throw new HttpError(404, 'Store not found');
  let sender, cid;
  if (req.merchant && req.merchant.store === store.id && req.body.customerId) {
    sender = 'store'; cid = String(req.body.customerId);
    if (!db.prepare('SELECT 1 FROM messages WHERE store_id = ? AND customer_id = ?').get(store.id, cid)) throw new HttpError(404, 'Conversation not found');
  } else { sender = 'customer'; cid = needShopper(req).id; }
  db.prepare('INSERT INTO messages (store_id, customer_id, sender, text, ts) VALUES (?,?,?,?,?)').run(store.id, cid, sender, text, Date.now());
  broadcast('message');
  res.status(201);
  return { ok: true };
}));

// ---------- voice & video calls (WebRTC; the server only passes messages) ----------
const callOut = r => ({ id: r.id, store: r.store_id, cid: r.customer_id, who: r.customer_name, kind: r.kind, status: r.status, ts: r.created_at, answered: r.answered_at, ended: r.ended_at });
const live = new Map(); // callId -> { id, store, cid, name, kind, state, timer }
const ICE = (() => { try { return JSON.parse(process.env.ICE_SERVERS || ''); } catch { return null; } })() || [{ urls: 'stun:stun.l.google.com:19302' }];
app.get('/api/calls/config', route(() => ({ iceServers: ICE })));
function finishCall(c, status) {
  if (!live.has(c.id)) return;
  clearTimeout(c.timer); live.delete(c.id);
  db.prepare('UPDATE calls SET status = ?, ended_at = ? WHERE id = ?').run(status, Date.now(), c.id);
  broadcast('call');
}
const toStore = c => cl => cl.store === c.store;
const toShopper = c => cl => cl.cid === c.cid;
app.post('/api/calls', route((req, res) => {
  const me = needShopper(req);
  const kind = req.body && req.body.kind === 'video' ? 'video' : 'audio';
  const st = db.prepare('SELECT id, name FROM stores WHERE id = ?').get(String((req.body && req.body.storeId) || ''));
  if (!st) throw new HttpError(404, 'Store not found');
  // A video call ties up a salesperson like a visit, so it goes through the shop's queue:
  // the shopper can only video-call once the shop has called their video token.
  const tok = kind === 'video' ? db.prepare("SELECT * FROM queue WHERE store_id = ? AND customer_id = ? AND day = ? AND kind = 'video' AND status IN ('called','serving')").get(st.id, me.id, dayKey(Date.now())) : null;
  const item = tok && tok.product_id ? getProduct(tok.product_id) : null;
  if (kind === 'video' && !tok)
    throw new HttpError(409, `Video calls with ${st.name} go through its queue. Take a video-call token and you can call when it’s your turn.`);
  for (const c of live.values()) if (c.cid === me.id) finishCall(c, 'ended');   // one call at a time
  const id = 'call_' + crypto.randomBytes(8).toString('hex'), now = Date.now();
  db.prepare('INSERT INTO calls (id, store_id, customer_id, kind, status, created_at) VALUES (?,?,?,?,?,?)').run(id, st.id, me.id, kind, 'ringing', now);
  const c = { id, store: st.id, cid: me.id, name: me.name, kind, state: 'ringing' };
  c.timer = setTimeout(() => {   // nobody answered
    sendTo(toShopper(c), 'call', { id, type: 'missed' }); sendTo(toStore(c), 'call', { id, type: 'missed' });
    finishCall(c, 'missed');
  }, 40000);
  live.set(id, c);
  const rang = sendTo(toStore(c), 'call', { id, type: 'ring', kind, store: st.id, storeName: st.name, customer: me.name + (tok ? ` · token #${tok.token}` : '') + (item ? ` · wants to see ${item.name}${tok.size ? ' (size ' + tok.size + ')' : ''}` : '') });
  broadcast('call');
  res.status(201);
  return { id, storeOnline: rang > 0, storeName: st.name };
}));
app.post('/api/calls/:id/signal', route(req => {
  const c = live.get(req.params.id);
  if (!c) throw new HttpError(404, 'This call has ended');
  const fromStore = req.merchant && req.merchant.store === c.store;
  const fromShopper = req.shopper && req.shopper.id === c.cid;
  if (!fromStore && !fromShopper) throw new HttpError(403, 'Not your call');
  const type = String((req.body && req.body.type) || '');
  if (!['accept', 'decline', 'offer', 'answer', 'ice', 'end', 'media'].includes(type)) throw new HttpError(400, 'Unknown signal');
  if ((type === 'accept' || type === 'decline') && !fromStore) throw new HttpError(403, 'Only the store can answer');
  const data = req.body.data === undefined ? null : req.body.data;
  if (JSON.stringify(data || '').length > 20000) throw new HttpError(413, 'Signal too large');
  const target = fromStore ? toShopper(c) : toStore(c);
  sendTo(target, 'call', { id: c.id, type, data, from: fromStore ? 'store' : 'shopper' });
  if (type === 'accept' && c.state === 'ringing') {
    c.state = 'active'; clearTimeout(c.timer);
    db.prepare("UPDATE calls SET status = 'answered', answered_at = ? WHERE id = ?").run(Date.now(), c.id);
    // tell the store owner's other open screens that this call was picked up
    sendTo(cl => toStore(c)(cl), 'call', { id: c.id, type: 'taken' });
  }
  if (type === 'decline') finishCall(c, 'declined');
  if (type === 'end') finishCall(c, c.state === 'active' ? 'completed' : (fromShopper ? 'cancelled' : 'declined'));
  return { ok: true };
}));

// Live event stream
app.post('/api/events/ticket', route(req => {
  const as = Array.isArray(req.body && req.body.as) ? req.body.as : ['shopper', 'store'];
  const t = crypto.randomBytes(16).toString('hex');
  tickets.set(t, { cid: as.includes('shopper') && req.shopper ? req.shopper.id : null, store: as.includes('store') && req.merchant ? req.merchant.store : null, exp: Date.now() + 60000 });
  return { ticket: t };
}));
app.get('/api/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  const t = tickets.get(String(req.query.ticket || ''));
  if (t) tickets.delete(String(req.query.ticket));
  const c = { res, cid: t && t.exp > Date.now() ? t.cid : null, store: t && t.exp > Date.now() ? t.store : null };
  clients.add(c);
  req.on('close', () => clients.delete(c));
});

// Demo only: put the sample data back
app.post('/api/admin/reset', route(() => {
  if (!DEMO_RESET) throw new HttpError(403, 'Reset is turned off on this server');
  seed();
  SIM.stores.clear(); SIM.orders.clear(); SIM.queues.clear(); SIM.all = false;
  for (const f of fs.readdirSync(UPLOADS)) if (/^[a-f0-9]{24}\.(jpg|png|webp)$/.test(f)) fs.rmSync(path.join(UPLOADS, f), { force: true });
  broadcast('reset');
  return { ok: true };
}));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`hometown threads running:\n  app:            http://localhost:${PORT}\n  store portal:   http://localhost:${PORT}/#store`);
    lanLinks().forEach(l => console.log(`  phone (${l.name}): ${l.url}`));
    console.log('  or click "Open on your phone" in the app for a QR code.');
  });
  if (HTTPS_ON) {
    try {
      const https = require('https');
      const keyF = path.join(DATA_DIR, 'local-key.pem'), certF = path.join(DATA_DIR, 'local-cert.pem'), ipsF = path.join(DATA_DIR, 'local-cert.ips');
      const ips = ['127.0.0.1', ...lanIPs()].sort().join(',');
      if (!fs.existsSync(certF) || !fs.existsSync(ipsF) || fs.readFileSync(ipsF, 'utf8') !== ips) {
        // self-signed certificate for this laptop's addresses (phones show a warning once)
        const pem = require('selfsigned').generate([{ name: 'commonName', value: 'hometown threads (local)' }], {
          days: 825, keySize: 2048, algorithm: 'sha256',
          extensions: [{ name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, ...ips.split(',').map(ip => ({ type: 7, ip }))] }]
        });
        fs.writeFileSync(keyF, pem.private); fs.writeFileSync(certF, pem.cert); fs.writeFileSync(ipsF, ips);
      }
      https.createServer({ key: fs.readFileSync(keyF), cert: fs.readFileSync(certF) }, app)
        .listen(HTTPS_PORT, () => console.log(`  secure (for calls on phones): https://<this-laptop-ip>:${HTTPS_PORT}`));
    } catch (e) { console.log('  (https not started: ' + e.message + ')'); }
  }
}
module.exports = app;
module.exports.simTick = simTick;
