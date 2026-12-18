// SQLite database: schema, sample data and small helpers.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'hometown.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, area TEXT, km REAL, rating REAL, rev INTEGER,
  col TEXT, tag TEXT, hrs TEXT, x INTEGER, y INTEGER,
  pin_salt TEXT NOT NULL, pin_hash TEXT NOT NULL,
  views INTEGER DEFAULT 0, base_sales INTEGER DEFAULT 0, week TEXT DEFAULT '[]',
  address TEXT, lat REAL, lng REAL, img TEXT
);
CREATE TABLE IF NOT EXISTS shoppers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY, g TEXT, name TEXT NOT NULL, type TEXT NOT NULL, cats TEXT NOT NULL,
  fam TEXT, col TEXT, price INTEGER NOT NULL, store_id TEXT NOT NULL REFERENCES stores(id),
  stock TEXT NOT NULL, rating REAL DEFAULT 5, rc INTEGER DEFAULT 0, fab TEXT,
  hidden INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, type TEXT NOT NULL CHECK (type IN ('reserve','order')),
  product_id TEXT NOT NULL REFERENCES products(id), size TEXT NOT NULL,
  store_id TEXT NOT NULL REFERENCES stores(id), customer_id TEXT NOT NULL REFERENCES shoppers(id),
  status TEXT NOT NULL, hold_days INTEGER, pay TEXT, total INTEGER NOT NULL,
  created_at INTEGER NOT NULL, history TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, store_id TEXT NOT NULL REFERENCES stores(id),
  customer_id TEXT NOT NULL REFERENCES shoppers(id), sender TEXT NOT NULL CHECK (sender IN ('customer','store')),
  text TEXT NOT NULL, ts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT UNIQUE, product_id TEXT NOT NULL REFERENCES products(id),
  store_id TEXT NOT NULL REFERENCES stores(id), customer_id TEXT NOT NULL REFERENCES shoppers(id),
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5), text TEXT, ts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, store_id TEXT NOT NULL REFERENCES stores(id), img TEXT NOT NULL,
  text TEXT, product_id TEXT, ts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS searches (term TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS calls (
  id TEXT PRIMARY KEY, store_id TEXT NOT NULL REFERENCES stores(id),
  customer_id TEXT NOT NULL REFERENCES shoppers(id), kind TEXT NOT NULL CHECK (kind IN ('audio','video')),
  status TEXT NOT NULL, created_at INTEGER NOT NULL, answered_at INTEGER, ended_at INTEGER
);
CREATE TABLE IF NOT EXISTS queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT, store_id TEXT NOT NULL REFERENCES stores(id),
  customer_id TEXT NOT NULL REFERENCES shoppers(id), day TEXT NOT NULL, token INTEGER NOT NULL, pos REAL NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('visit','video')), note TEXT,
  status TEXT NOT NULL CHECK (status IN ('waiting','called','serving','done','left','noshow')),
  late INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, called_at INTEGER, served_at INTEGER, done_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_queue_store ON queue(store_id, day);
CREATE INDEX IF NOT EXISTS idx_calls_store ON calls(store_id, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_store ON orders(store_id);
CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_products_store ON products(store_id);
CREATE INDEX IF NOT EXISTS idx_messages_store ON messages(store_id, customer_id);
`);

// migrations for databases created by earlier versions
const cols = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
for (const [c, d] of [['address', 'TEXT'], ['lat', 'REAL'], ['lng', 'REAL'], ['img', 'TEXT']]) if (!cols('stores').includes(c)) db.exec(`ALTER TABLE stores ADD COLUMN ${c} ${d}`);
if (!cols('products').includes('img')) db.exec('ALTER TABLE products ADD COLUMN img TEXT');
if (!cols('products').includes('cost')) db.exec('ALTER TABLE products ADD COLUMN cost INTEGER');
if (!db.prepare('PRAGMA table_info(orders)').all().some(c => c.name === 'qty')) db.exec('ALTER TABLE orders ADD COLUMN qty INTEGER NOT NULL DEFAULT 1');
for (const [c, d] of [['tip', 'INTEGER NOT NULL DEFAULT 0'], ['discount', 'INTEGER NOT NULL DEFAULT 0'], ['donate', 'INTEGER NOT NULL DEFAULT 0'], ['coupon', 'TEXT'], ['note', 'TEXT'], ['grp', 'TEXT']]) if (!cols('orders').includes(c)) db.exec(`ALTER TABLE orders ADD COLUMN ${c} ${d}`);
for (const [c, v] of [['product_id', 'TEXT'], ['size', 'TEXT']]) if (!cols('queue').includes(c)) db.exec(`ALTER TABLE queue ADD COLUMN ${c} ${v}`);
for (const [c, v] of [['q_open', 'INTEGER NOT NULL DEFAULT 1'], ['q_min', 'INTEGER NOT NULL DEFAULT 6'], ['q_desks', 'INTEGER NOT NULL DEFAULT 1']]) if (!cols('stores').includes(c)) db.exec(`ALTER TABLE stores ADD COLUMN ${c} ${v}`);
if (!cols('shoppers').includes('plus_until')) db.exec('ALTER TABLE shoppers ADD COLUMN plus_until INTEGER');
for (const [c, d] of [['sim', 'INTEGER NOT NULL DEFAULT 0'], ['arrive', 'INTEGER'], ['dest', 'TEXT']]) if (!cols('orders').includes(c)) db.exec(`ALTER TABLE orders ADD COLUMN ${c} ${d}`);
for (const [c, d] of [['speed', 'TEXT'], ['eta', 'INTEGER'], ['tryd', 'INTEGER NOT NULL DEFAULT 0'], ['fee', 'INTEGER NOT NULL DEFAULT 0']]) if (!cols('orders').includes(c)) db.exec(`ALTER TABLE orders ADD COLUMN ${c} ${d}`);

function hashPin(pin, salt) {
  return crypto.scryptSync(String(pin), salt, 32).toString('hex');
}

function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// Demo PIN for every sample store (documented in README). Change it with DEMO_PIN.
const DEMO_PIN = process.env.DEMO_PIN || '1234';

// Real clothing shops in Pune (names, areas and addresses from public listings; map points are approximate).
// Stock, prices, ratings and sales below are SAMPLE data for this prototype, not the shops' real figures.
const HOME = { lat: 18.5158, lng: 73.8412, label: 'Deccan Gymkhana, Pune 411004' };
const STORES = [
  // id, name, area, address, lat, lng, rating, reviews, colour, tag, hours, photo, sales, week
  ['raymond', 'The Raymond Shop', 'Laxmi Road', 'Laxmi Road, near Samadhan Chowk, Budhwar Peth, Pune', 18.5146, 73.8560, 4.5, 124, '#2f4a6d', 'Menswear · Shirts · Suits', '10:30 AM – 9 PM', 'samadhan', 13900, [6200, 7400, 5900, 9100, 8800, 12400]],
  ['manyavar', 'Manyavar & Mohey', 'Laxmi Road', 'Laxmi Road, Budhwar Peth, Pune 411030', 18.514522, 73.853051, 4.7, 211, '#9b2348', 'Men’s ethnic · Sherwanis', '10:30 AM – 9:30 PM', 'huzurpaga', 17500, [7000, 9800, 8800, 12000, 10400, 15600]],
  ['kalaniketan', 'Kala Niketan', 'Laxmi Road', '357 Narayan Peth, Chitrashala Chowk, opp. Bhanuvilas Theatre, Laxmi Road, Pune', 18.5157, 73.8487, 4.6, 156, '#a8132f', 'Sarees · Kanjeevaram silks', '10 AM – 9 PM', 'laxmi', 29100, [9000, 14000, 8000, 21000, 17500, 26000]],
  ['chirmangal', 'Chirmangal Sarees', 'Kunte Chowk', 'Sevasadan Building, 613/14 Laxmi Road, Kunte Chowk, Sadashiv Peth, Pune', 18.5143, 73.8496, 4.5, 98, '#1f6f6b', 'Sarees · Wedding shopping', '10 AM – 9 PM', 'kunte', 9950, [4100, 5200, 3900, 6800, 7200, 8900]],
  ['ethnicroom', 'Ethnic Room', 'FC Road', 'Fergusson College Road, Shivajinagar, Pune 411004', 18.5225, 73.8410, 4.4, 76, '#7a6a2a', 'Handloom · Kurtas', '10:30 AM – 9 PM', 'fcroad', 6250, [2900, 3600, 3300, 4800, 4200, 5600]],
  ['pantaloons', 'Pantaloons', 'SGS Mall, Camp', 'SGS Mall, Moledina Road, Camp, Pune 411001', 18.5197, 73.8776, 4.2, 64, '#c0702c', 'Casual · Denim · Kids', '11 AM – 10 PM', null, 8300, [3800, 4100, 5200, 4700, 6100, 7400]],
  ['ethnicstory', 'Ethnic Story', 'Aundh', 'Aundh, Pune 411007', 18.5590, 73.8075, 4.5, 51, '#8a4b9a', 'Bridal · Party wear', '11 AM – 8:30 PM', null, 4600, [1800, 2600, 2100, 3300, 2900, 4100]],
  ['karagiri', 'Karagiri Studio', 'Koregaon Park', 'Koregaon Park, Pune 411001', 18.5378, 73.8935, 4.8, 88, '#a33a5a', 'Lehengas · Wedding couture', '11 AM – 9 PM', null, 19100, [8000, 11000, 7000, 15000, 13500, 18000]]
];
const VIEWS = { raymond: 142, manyavar: 118, kalaniketan: 131, chirmangal: 88, ethnicroom: 61, pantaloons: 73, ethnicstory: 40, karagiri: 96 };
// distance (km, straight line) from the shopper's area, and a point on the small drawn map
function geo(lat, lng) {
  const R = 6371, r = x => x * Math.PI / 180;
  const dy = (lat - HOME.lat) * 111.2, dx = (lng - HOME.lng) * 111.2 * Math.cos(r(HOME.lat));
  const a = Math.sin(r(lat - HOME.lat) / 2) ** 2 + Math.cos(r(HOME.lat)) * Math.cos(r(lat)) * Math.sin(r(lng - HOME.lng) / 2) ** 2;
  const km = Math.round(2 * R * Math.asin(Math.sqrt(a)) * 10) / 10;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  return { km, x: Math.round(clamp(166 + dx * 42, 20, 340)), y: Math.round(clamp(210 - dy * 42, 30, 320)) };
}

const PRODUCTS = [
  { id: 'p1', name: 'Black polo shirt', type: 'shirt', cats: ['men'], fam: 'black', col: '#1f1d24', price: 1499, store: 'raymond', stock: { S: 2, M: 3, L: 1, XL: 0, XXL: 1 }, rating: 4.7, rc: 124, fab: 'Cotton piqué · Regular fit' },
  { id: 'p2', name: 'Black casual shirt', type: 'shirt', cats: ['men'], fam: 'black', col: '#1f1d24', price: 1199, store: 'pantaloons', stock: { S: 0, M: 2, L: 4, XL: 1 }, rating: 4.4, rc: 76, fab: 'Poly-cotton · Regular fit' },
  { id: 'p4', name: 'White formal shirt', type: 'shirt', cats: ['men'], fam: 'white', col: '#f1ece2', price: 1799, store: 'raymond', stock: { S: 1, M: 4, L: 3, XL: 2 }, rating: 4.6, rc: 58, fab: 'Cotton dobby · Tailored fit' },
  { id: 'p5', name: 'Denim casual shirt', type: 'shirt', cats: ['men'], fam: 'blue', col: '#5b7ea6', price: 999, store: 'pantaloons', stock: { S: 2, M: 2, L: 1 }, rating: 4.3, rc: 33, fab: 'Washed denim · Regular fit' },
  { id: 'p6', name: 'Teal anarkali kurta with dupatta', type: 'dress', cats: ['women', 'ethnic'], fam: 'green', col: '#1f6f6b', price: 2499, store: 'ethnicstory', stock: { S: 1, M: 2, L: 0 }, rating: 4.8, rc: 88, fab: 'Printed cotton silk · Red dupatta' },
  { id: 'p7', name: 'Yellow block-print kurta', type: 'kurta', cats: ['women', 'ethnic'], fam: 'yellow', col: '#d8b13d', price: 1299, store: 'ethnicroom', stock: { S: 3, M: 2, L: 2, XL: 1 }, rating: 4.5, rc: 64, fab: 'Handblock cotton' },
  { id: 'p8', name: 'Red Banarasi silk saree', type: 'saree', cats: ['women', 'ethnic'], fam: 'red', col: '#a8132f', price: 5499, store: 'kalaniketan', stock: { Free: 3 }, rating: 4.9, rc: 112, fab: 'Silk with zari paisley border' },
  { id: 'p9', name: 'Green handloom cotton saree', type: 'saree', cats: ['women', 'ethnic'], fam: 'green', col: '#9bb83a', price: 1899, store: 'chirmangal', stock: { Free: 5 }, rating: 4.6, rc: 47, fab: 'Handloom cotton · Woven border' },
  { id: 'p10', name: 'Pink embroidered lehenga', type: 'lehenga', cats: ['women', 'ethnic'], fam: 'pink', col: '#e7a1b0', price: 7800, store: 'karagiri', stock: { S: 1, M: 1, L: 2 }, rating: 4.7, rc: 39, fab: 'Net with sequin and thread work' },
  { id: 'p11', name: 'Red bridal lehenga', type: 'lehenga', cats: ['women', 'ethnic'], fam: 'red', col: '#8c0f2a', price: 18500, store: 'karagiri', stock: { M: 1, L: 1 }, rating: 4.9, rc: 22, fab: 'Raw silk with zardozi' },
  { id: 'p12', name: 'Sky blue men’s kurta', type: 'kurta', cats: ['men', 'ethnic'], fam: 'blue', col: '#8db4d8', price: 1899, store: 'manyavar', stock: { M: 2, L: 2, XL: 1 }, rating: 4.6, rc: 51, fab: 'Silk blend · Self embroidery' },
  { id: 'p13', name: 'Ivory sherwani set', type: 'sherwani', cats: ['men', 'ethnic'], fam: 'white', col: '#ece0c4', price: 12999, store: 'manyavar', stock: { M: 1, L: 1, XL: 1 }, rating: 4.8, rc: 27, fab: 'Jacquard silk · With stole' },
  { id: 'p14', name: 'Light wash slim jeans', type: 'jeans', cats: ['men', 'women'], fam: 'blue', col: '#9fb4c8', price: 1499, store: 'pantaloons', stock: { 30: 2, 32: 3, 34: 1, 36: 0 }, rating: 4.4, rc: 92, fab: 'Stretch denim' },
  { id: 'p15', name: 'Olive graphic tee', type: 'tshirt', cats: ['men', 'women'], fam: 'green', col: '#55702f', price: 499, store: 'pantaloons', stock: { S: 4, M: 5, L: 2 }, rating: 4.2, rc: 120, fab: 'Cotton jersey' },
  { id: 'p16', name: 'Girls floral frock', type: 'frock', cats: ['kids'], fam: 'pink', col: '#e48fa6', price: 899, store: 'pantaloons', stock: { '2-3Y': 2, '4-5Y': 3, '6-7Y': 0 }, rating: 4.7, rc: 36, fab: 'Printed cotton · Lace trim' },
  { id: 'p17', name: 'Kurta pyjama with Nehru jacket', type: 'kurta', cats: ['men', 'ethnic'], fam: 'white', col: '#e9dcc0', price: 3499, store: 'manyavar', stock: { M: 2, L: 2, XL: 1 }, rating: 4.5, rc: 19, fab: 'Cotton kurta · Jute-silk jacket' },
  { id: 'p18', name: 'Floral summer dress', type: 'dress', cats: ['women'], fam: 'pink', col: '#e8a07c', price: 1199, store: 'pantaloons', stock: { S: 2, M: 3, L: 1 }, rating: 4.4, rc: 44, fab: 'Cotton print · Square neck' },
  { id: 'p19', name: 'White printed kurta', type: 'kurta', cats: ['women', 'ethnic'], fam: 'white', col: '#f2ede3', price: 1699, store: 'ethnicroom', stock: { S: 1, M: 2, L: 1 }, rating: 4.7, rc: 73, fab: 'Cotton · Hand-printed motifs' },
  { id: 'p20', name: 'Gold tissue silk saree', type: 'saree', cats: ['women', 'ethnic'], fam: 'yellow', col: '#d9c48f', price: 8999, store: 'kalaniketan', stock: { Free: 2 }, rating: 4.8, rc: 31, fab: 'Tissue silk · Zari pallu' },
  { id: 'p21', name: 'Gold and pink bridal lehenga', type: 'lehenga', cats: ['women', 'ethnic'], fam: 'pink', col: '#c9a96e', price: 24500, store: 'karagiri', stock: { S: 1, M: 1 }, rating: 4.9, rc: 14, fab: 'Silk with heavy embroidery' },
  { id: 'p22', name: 'Royal blue silk saree', type: 'saree', cats: ['women', 'ethnic'], fam: 'blue', col: '#2a3f9a', price: 3299, store: 'chirmangal', stock: { Free: 4 }, rating: 4.6, rc: 41, fab: 'Art silk · Woven buta' },
  { id: 'p23', name: 'Gold Kanjeevaram silk saree', type: 'saree', cats: ['women', 'ethnic'], fam: 'yellow', col: '#c9a23a', price: 11999, store: 'kalaniketan', stock: { Free: 2 }, rating: 4.9, rc: 57, fab: 'Pure Kanjeevaram silk · Contrast pallu' },
  { id: 'p24', name: 'Purple Banarasi brocade saree', type: 'saree', cats: ['women', 'ethnic'], fam: 'pink', col: '#5b3a8c', price: 6499, store: 'kalaniketan', stock: { Free: 3 }, rating: 4.7, rc: 38, fab: 'Banarasi brocade · Paisley border' },
  { id: 'p25', name: 'Maroon bridal lehenga with dupatta', type: 'lehenga', cats: ['women', 'ethnic'], fam: 'red', col: '#8e1c2c', price: 21500, store: 'karagiri', stock: { S: 1, M: 1, L: 1 }, rating: 4.8, rc: 18, fab: 'Velvet and net · Zari and stone work' },
  { id: 'p26', name: 'Rust lehenga with jacket blouse', type: 'lehenga', cats: ['women', 'ethnic'], fam: 'red', col: '#a8432a', price: 8999, store: 'ethnicstory', stock: { S: 1, M: 2, L: 1 }, rating: 4.6, rc: 24, fab: 'Printed cotton silk · Embroidered jacket' },
  { id: 'p27', name: 'Ivory chikankari lehenga', type: 'lehenga', cats: ['women', 'ethnic'], fam: 'white', col: '#efe9dc', price: 14999, store: 'karagiri', stock: { S: 1, M: 1 }, rating: 4.9, rc: 21, fab: 'Georgette · Lucknowi chikankari' },
  { id: 'p28', name: 'Blush pink sequin lehenga', type: 'lehenga', cats: ['women', 'ethnic'], fam: 'pink', col: '#ecb6c1', price: 12499, store: 'ethnicstory', stock: { S: 2, M: 1, L: 1 }, rating: 4.7, rc: 29, fab: 'Net · Sequin and thread work' },
  { id: 'p29', name: 'Green straight kurta', type: 'kurta', cats: ['women', 'ethnic'], fam: 'green', col: '#3f9a3a', price: 1099, store: 'ethnicroom', stock: { S: 2, M: 3, L: 2, XL: 1 }, rating: 4.4, rc: 52, fab: 'Cotton · Printed hem' },
  { id: 'p30', name: 'Cream cotton kurta for men', type: 'kurta', cats: ['men', 'ethnic'], fam: 'white', col: '#eee6d2', price: 1299, store: 'manyavar', stock: { M: 3, L: 3, XL: 2, XXL: 1 }, rating: 4.5, rc: 66, fab: 'Cotton · Mandarin collar' },
  { id: 'p31', name: 'Elephant print A-line kurta', type: 'kurta', cats: ['women', 'ethnic'], fam: 'white', col: '#d9d4cf', price: 1399, store: 'ethnicroom', stock: { S: 1, M: 2, L: 2 }, rating: 4.6, rc: 35, fab: 'Cotton · Block print' },
  { id: 'p32', name: 'White crew-neck tee', type: 'tshirt', cats: ['men', 'women'], fam: 'white', col: '#f4f4f2', price: 399, store: 'pantaloons', stock: { S: 5, M: 6, L: 4, XL: 2 }, rating: 4.3, rc: 210, fab: 'Combed cotton · Regular fit' },
  { id: 'p33', name: 'Black skinny jeans', type: 'jeans', cats: ['women'], fam: 'black', col: '#1c1c22', price: 1599, store: 'pantaloons', stock: { 26: 1, 28: 3, 30: 2, 32: 1 }, rating: 4.5, rc: 88, fab: 'Power-stretch denim · High rise' },
  { id: 'p34', name: 'Rose print cotton frock', type: 'frock', cats: ['kids'], fam: 'pink', col: '#e9a0a8', price: 749, store: 'pantaloons', stock: { '2-3Y': 2, '4-5Y': 2, '6-7Y': 1 }, rating: 4.6, rc: 27, fab: 'Cotton · Lace yoke' },
  { id: 'p35', name: 'Cream Oxford shirt', type: 'shirt', cats: ['men'], fam: 'white', col: '#efe7d6', price: 1699, store: 'raymond', stock: { S: 1, M: 3, L: 3, XL: 1 }, rating: 4.6, rc: 47, fab: 'Oxford cotton · Button-down collar' }
];
// Sample cost price (what the shop paid), so the seller dashboard can show profit. Shops can edit it.
const costOf = p => Math.round(p.price * (0.52 + (p.id.length + parseInt(p.id.slice(1), 10) % 7) * 0.025) / 10) * 10;

const SEARCHES = { 'black shirt': 41, 'kurta for wedding': 33, 'lehenga under 10000': 27, 'banarasi saree': 22, 'saree near me': 19, 'kids party wear': 12 };

// Local date (Pune time on the server) used to number queue tokens from 1 each day
const dayKey = t => { const x = new Date(t); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };

function seed() {
  const now = Date.now(), ago = m => now - m * 60000;
  tx(() => {
    db.exec('DELETE FROM queue; DELETE FROM posts; DELETE FROM reviews; DELETE FROM calls; DELETE FROM messages; DELETE FROM orders; DELETE FROM products; DELETE FROM shoppers; DELETE FROM searches; DELETE FROM stores;');
    const ins = db.prepare('INSERT INTO stores (id,name,area,km,rating,rev,col,tag,hrs,x,y,pin_salt,pin_hash,views,base_sales,week,address,lat,lng,img) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    for (const [id, name, area, address, lat, lng, rating, rev, col, tag, hrs, img, sales, week] of STORES) {
      const salt = crypto.randomBytes(16).toString('hex'), g = geo(lat, lng);
      ins.run(id, name, area, g.km, rating, rev, col, tag, hrs, g.x, g.y, salt, hashPin(DEMO_PIN, salt), VIEWS[id], sales, JSON.stringify(week), address, lat, lng, img ? `/img/stores/${img}.jpg` : null);
    }
    const ip = db.prepare('INSERT INTO products (id,g,name,type,cats,fam,col,price,store_id,stock,rating,rc,fab,hidden,created_at,img,cost) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?)');
    PRODUCTS.forEach((p, i) => ip.run(p.id, p.g || null, p.name, p.type, JSON.stringify(p.cats), p.fam, p.col, p.price, p.store, JSON.stringify(p.stock), p.rating, p.rc, p.fab, ago(10000 + i), `/img/products/${p.id}.jpg`, costOf(p)));
    const ish = db.prepare('INSERT INTO shoppers (id,name,created_at) VALUES (?,?,?)');
    [['seed-aarav', 'Aarav'], ['seed-meera', 'Meera'], ['seed-sneha', 'Sneha']].forEach(([id, n]) => ish.run(id, n, ago(9000)));
    const io = db.prepare('INSERT INTO orders (id,type,product_id,size,store_id,customer_id,status,hold_days,pay,total,created_at,history) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
    io.run('HT12331', 'reserve', 'p4', 'L', 'raymond', 'seed-aarav', 'held', 1, null, 1199, ago(52), JSON.stringify([['new', ago(52)], ['held', ago(47)]]));
    io.run('HT12332', 'order', 'p13', 'L', 'manyavar', 'seed-meera', 'done', null, 'upi', 13028, ago(190), JSON.stringify([['new', ago(190)], ['packed', ago(180)], ['out', ago(150)], ['done', ago(120)]]));
    io.run('HT12333', 'reserve', 'p8', 'Free', 'kalaniketan', 'seed-sneha', 'held', 2, null, 5499, ago(80), JSON.stringify([['new', ago(80)], ['held', ago(75)]]));
    // Sample reviews so pages aren't empty (marked as samples in the UI).
    const SHOPPERS = [['seed-r1', 'Ananya'], ['seed-r2', 'Rohit'], ['seed-r3', 'Kavya'], ['seed-r4', 'Siddharth'], ['seed-r5', 'Pooja']];
    SHOPPERS.forEach(([id, n]) => ish.run(id, n, ago(20000)));
    const REV = [
      ['p8', 5, 'Colour is even richer in person. Arrived in 11 minutes, I tried it at the door and kept it.'],
      ['p8', 4, 'Lovely zari. The shop video-called me first to show the border, which helped.'],
      ['p4', 5, 'Needed a shirt for an interview the next morning — got it in 14 minutes. Fit is spot on.'],
      ['p4', 4, 'Good cotton, slightly long in the sleeves.'],
      ['p13', 5, 'Reserved it, tried two sizes at the shop, bought the L. No back-and-forth returns.'],
      ['p12', 4, 'Comfortable kurta for daily wear. Rider waited while I checked the size.'],
      ['p21', 5, 'Stunning lehenga. Booked a trial slot and the shop had everything ready.'],
      ['p6', 4, 'Nice print, true to size.'],
      ['p10', 5, 'Exactly like the photo. Fast and polite delivery.'],
      ['p14', 4, 'Good jeans for the price, got them within the hour.']
    ];
    const ir = db.prepare('INSERT INTO reviews (product_id, store_id, customer_id, rating, text, ts) VALUES (?,?,?,?,?,?)');
    const pstore = Object.fromEntries(PRODUCTS.map(p => [p.id, p.store]));
    REV.forEach(([pid, r, t], i) => { if (pstore[pid]) ir.run(pid, pstore[pid], SHOPPERS[i % SHOPPERS.length][0], r, t, ago(60 * 24 * (i + 1))); });
    // Sample "new arrivals" posts from shops
    const ipo = db.prepare('INSERT INTO posts (store_id, img, text, product_id, ts) VALUES (?,?,?,?,?)');
    [['kalaniketan', 'p23', 'Fresh from Kanchipuram this morning — pure silk, only 2 pieces.', 180], ['karagiri', 'p27', 'Our new ivory chikankari lehenga is in. Book a trial slot!', 300],
     ['ethnicstory', 'p28', 'Blush pink for the sangeet season ✨', 420], ['raymond', 'p35', 'New Oxford shirts, every size in stock.', 600],
     ['pantaloons', 'p33', 'Black skinny jeans restocked in 28 and 30.', 900], ['manyavar', 'p30', 'Cotton kurtas for the puja week — from ₹1,299.', 1300]]
      .forEach(([st, pid, t, m]) => ipo.run(st, `/img/products/${pid}.jpg`, t, pid, ago(m)));
    const im = db.prepare('INSERT INTO messages (store_id,customer_id,sender,text,ts) VALUES (?,?,?,?,?)');
    im.run('raymond', 'seed-aarav', 'customer', 'Hi, can you keep the white formal shirt in L till 6?', ago(55));
    im.run('raymond', 'seed-aarav', 'store', 'Sure, it’s on hold for you. See you at 6!', ago(50));
    im.run('raymond', 'seed-aarav', 'customer', 'Thanks, I’ll come by at 6.', ago(49));
    // Sample walk-ins already in today's shop queues (so a busy shop looks busy)
    const day = dayKey(now);
    const iq = db.prepare('INSERT INTO queue (store_id,customer_id,day,token,pos,kind,note,status,created_at,called_at,served_at,done_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
    const WALK = ['seed-r1', 'seed-r2', 'seed-r3', 'seed-r4', 'seed-r5', 'seed-aarav', 'seed-meera', 'seed-sneha'];
    const NOTES = ['Bridal lehenga, need to try 3', 'Kurta set for a puja, size L', 'Saree for my mother', 'Looking for a sherwani', 'Office shirts, size M', null, null];
    // [store, served earlier today, now serving, waiting]
    [['kalaniketan', 9, 1, 4], ['karagiri', 6, 1, 5], ['manyavar', 11, 1, 3], ['ethnicstory', 4, 1, 2], ['chirmangal', 7, 0, 1], ['raymond', 5, 1, 2], ['pantaloons', 8, 1, 1], ['ethnicroom', 3, 0, 0]]
      .forEach(([sid, done, serving, waiting], si) => {
        let tok = 0;
        for (let i = 0; i < done; i++) { tok++; const c = ago(20 + (done - i) * 9 + 15), ca = c + 12 * 60000; iq.run(sid, WALK[(si + i) % 8], day, tok, tok, i % 4 === 3 ? 'video' : 'visit', null, i === 2 ? 'noshow' : 'done', c, ca, ca + 60000, ca + (5 + (i * 3) % 6) * 60000); }
        for (let i = 0; i < serving; i++) { tok++; const c = ago(26); iq.run(sid, WALK[(si + tok) % 8], day, tok, tok, 'visit', NOTES[(si + tok) % NOTES.length], 'serving', c, ago(4), ago(3), null); }
        for (let i = 0; i < waiting; i++) { tok++; const c = ago(18 - i * 3); iq.run(sid, WALK[(si + tok) % 8], day, tok, tok, i % 3 === 1 ? 'video' : 'visit', NOTES[(si + tok) % NOTES.length], 'waiting', c, null, null, null); }
      });
    db.exec("UPDATE stores SET q_open = 1, q_min = 6, q_desks = 1; UPDATE stores SET q_desks = 2 WHERE id IN ('karagiri','pantaloons')");
    const is = db.prepare('INSERT INTO searches (term,count) VALUES (?,?)');
    for (const [t, c] of Object.entries(SEARCHES)) is.run(t, c);
  });
}

// reseed when the database is empty or still holds the old made-up stores
if (!db.prepare('SELECT COUNT(*) AS c FROM queue').get().c || !db.prepare('SELECT COUNT(*) AS c FROM stores').get().c || !db.prepare("SELECT 1 FROM stores WHERE id = 'kalaniketan'").get() || !db.prepare('SELECT COUNT(*) AS c FROM reviews').get().c || !db.prepare("SELECT 1 FROM products WHERE id = 'p35'").get()) seed();

module.exports = { db, tx, seed, hashPin, dayKey, DATA_DIR, HOME };
