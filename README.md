# hometown threads

A hyperlocal fashion marketplace. Shoppers find what's in stock at clothing stores near them, get it delivered the same day (about 25–60 minutes, depending on how far the shop is), try it at the door, or reserve it at the shop. Store owners get a web portal for inventory, orders, chat and demand insights. Everything is live: when a shop confirms, the shopper's phone updates instantly.

Built for thingQbator Cohort 9 (Prototyping stage) by Pramod Yadav and Mohd Uzair Khan.

## What's inside

| Layer | Technology |
|---|---|
| Shopper app | One web app (HTML/CSS/JavaScript) for computers and phones: sidebar layout on a computer, full-screen with tab bar on a phone, installable |
| Older website | Amazon-style store-front at `/shop` (no longer linked from the app) |
| Seller centre | Separate address for shop owners: `/business` (own sign-in page) |
| API server | Node.js 22 + Express (REST) |
| Database | SQLite (built into Node 22, no setup needed) |
| Live updates | Server-Sent Events: every open screen refreshes when data changes |
| Sign-in | Signed session tokens; store PINs hashed with scrypt |
| Voice & video calls | Browser-to-browser calls (WebRTC); the server only rings and relays the setup messages |
| Search / AI assistant | Natural-language intent parser shared by app and server (`public/intent.js`) |

The server enforces the business rules. One unit of stock is locked per reservation or order inside a database transaction, so two shoppers can't buy the last piece. Order status can only move along allowed steps. A store can only change its own products and orders. Reservations that pass their hold window are released back to stock automatically.

## Run it on your laptop

You need **Node.js 22.5 or newer** (`node -v`). Then, in this folder:

```powershell
npm install
```

```powershell
npm start
```

Open **http://localhost:3000**. It opens the shopper app: one web app that fits the screen it's on.
- **On a computer:** a sidebar (Home, Explore, Map, Orders, Saved, style assistant), a search bar at the top, and wide pages: big home banner with photos, store and product grids, product page with the photo beside the details, map beside the store list.
- **On a phone:** full screen with a bottom tab bar, like a native app.

From the sidebar you can also open:
- **For shop owners**: the seller centre at `/business`, with its own sign-in. Customers only see a small “List your shop · Seller login” line in the footer, like Amazon and Zomato.

Demo sign-in: shoppers just type a first name. Every sample store uses PIN **1234**. Change it with the `DEMO_PIN` setting before the first start.

**Reset demo** (top right) puts the sample data back. Do this before each recording take.

### Shopping features
The app is laid out like a big online marketplace (maroon header with search, departments bar, deal banners), on both computer and phone:
- **Home:** rotating offer banners, category circles, *Deals of the day* with a countdown, four-up collections (wedding wear, under ₹1,999 …), shops near you, style-assistant banner, top picks, recently viewed.
- **Explore:** filters for category, price, size, stock and shop, and sorting by distance, price, rating or discount.
- **Product page:** photo gallery with close-up zoom, the shop's street photo, list price and discount, offers, live sizes, PIN-code delivery check, seller box with video call / call / chat / directions, compare across shops, highlights, rating breakdown, similar items.
- **Cart:** add from any card or product page, change quantity, save for later, price details with savings, one order per shop at checkout.

List prices, discounts and ratings are sample data, like stock and prices.

### Delivery speeds
Each shop's part of an order can come three ways. The server checks distance and works out the fee and promised time:

| Speed | When | Fee |
|---|---|---|
| **Express delivery** | Shops within 12 km. About 20 min for the shop to pack and hand over, then about 3.5 min per km in city traffic (Kala Niketan 0.8 km ≈ 25 min, Pantaloons 3.9 km ≈ 35 min, Karagiri 6 km ≈ 45 min) | ₹29 |
| **Schedule for later** | 1-hour windows from 9 AM to 11 PM, today or up to 6 days ahead | Free |
| **Pick up at the shop** | Ready in 15 minutes | Free |

There is no "10-minute delivery": a shop can be several kilometres away, so the promised time always grows with distance.

- **Try at the door:** the rider waits while you try it on; keep what fits, hand back the rest.
- Product cards and shop pages show the delivery time for that shop's distance (for example *~25 min · 0.8 km*).
- Tracking shows a live countdown and a rider moving from the shop to you. In the store portal the queue is sorted by when the rider is due.
- The website is desktop-first. The phone mock-up and side-by-side demo are gone; open the seller centre at `/business` in a second tab to show both sides live.

### Ordering features (inspired by food-delivery apps)
- **Schedule for later:** any 1-hour window from 9 AM to 11 PM, today or up to 6 days ahead.
- **Offers:** `WELCOME100` (₹100 off the first order, ₹999+), `FESTIVE15` (15% off up to ₹500, ₹2,999+), `FREEDEL` (free express delivery, ₹1,499+), `TRYHOME` (₹75 off with try at the door). Each offer says why it can't be used yet ("Add ₹1,500 more").
- **hometown Plus membership:** free express delivery. In the prototype it's a free 30-day trial, no payment.
- **Rider tip** (₹20 / ₹30 / ₹50), **delivery instructions** (leave at door, don't ring the bell…).
- **Bill details** list MRP, discount, delivery, coupon and tip. `public/pricing.js` is shared by the page and the server, so the server charges exactly what the page shows.
- **Reviews:** rate a delivered order (1–5 stars and a note); reviews show on the product and shop pages. The 10 seeded reviews are marked as samples.
- **Shop pages:** photo gallery, rating and delivery-time badges, open/closed status, Direction / Video call / Call / Chat / Bookmark / Share, and tabs for Overview, Shop online (by category), Reviews and Photos.
- **Home:** Collections, Offers for you, Order again. **Explore:** quick filter chips (Rating 4.5+, Great offers, Within 2 km, Under ₹2,000, In stock).
- **Tracking:** rider card (sample rider), your instructions, the full bill, Order again.

### Distance: shops near you
- **Map:** *Shops within 1 km / 2 km / 5 km / Any distance*. A dashed circle shows the range, shops outside it fade, and the list shows the shops inside, nearest first, with km and walk or auto time.
- **Explore:** a *Distance* filter (and *Within 2 km* chip on phones), plus *Nearest first* sorting.
- **Use my location:** measures from where you really are instead of Deccan Gymkhana. Your position stays in your browser and is not sent to the server. Browsers only share location on `localhost` or the secure `https://` link.
- Distances are straight-line. The 2D map is to scale up to about 3.5 km; shops further out sit at its edge.

### Shop queue (a live waiting list)
Busy shops get crowded, so shoppers can take a **token** instead of standing at the counter.
- **On a shop page:** *Shop queue* shows the token being served now, how many are waiting and the wait if you join. Choose **Visit the shop** or **Video call instead**, add what you're looking for (optional) and tap *Take token*.
- **Your token** (on the shop page, the top of Home, Orders and You, and a bar under the header) shows your place in line, the people ahead, your expected turn time and, for a visit, **when to leave home** (walking time under 1 km, otherwise by auto). If the wait is shorter than the trip, it says to start heading over now.
- **Alerts:** when you're 2nd in line, and when it's your turn (sound, vibration on phones, and the tab title). For a video-call token the shop is ready and you tap **Start video call**.
- **Video calls go through the queue.** *Book a video call* (shop page, product page) opens the queue with *Video call* chosen. The shopper can only ring once the shop calls their video token; the server refuses earlier video calls. Voice *Call* still rings straight away for a quick question.
- **Booking from an item:** *Book a video call* on a product page opens the queue right there (you stay on the item) with *Video call* chosen. The token carries that item and your selected size, so the shop sees the photo, name, size, price and stock in its queue and on the ringing call ("Priya · token #15 · wants to see Red Banarasi silk saree (size Free)"), and can have it ready.
- **Running late?** Let the next 2 people go first, once per token. **Leave the queue** gives your place to the next person.
- **Wait times** use each shop's real average from today's visits (the median of the last 8, once 3 are done) and how many staff serve at once. Until then they use the shop's own setting.
- **Shop side:** a **Queue** page in the seller centre: pause or open the queue, minutes per customer, how many people serve at once, **Call next**, then *They're here* / *Put back* / *No-show* / *Done*, and the waiting list with each customer's note and expected turn.
- **Demo:** each shop starts with sample walk-ins. On a token, *Watch it move (demo)* makes the shop serve the people ahead every few seconds. In the seller simulator, *Sample shoppers order* also adds walk-ins and *Run my orders automatically* runs the queue.

### Removed because they didn't make sense
- **10-minute "Flash" delivery**: not realistic when the shop can be kilometres away. Replaced by distance-based express delivery.
- **3D product view** (a photo wrapped on a spinning dress form) and **3D shop map**: they looked like a demo trick and didn't help anyone choose clothes. The real street map does the job.
- **₹5 clothes-drive round-up**: there was no real charity behind it.

### Open it on your phone (scan the QR code)
Click **Open on your phone** at the bottom of the sidebar (or use the panel next to the phone in the side-by-side demo) to see a QR code. Point your phone camera at it and tap the link: the same app opens full-screen on your phone (`/#app`), talking to the server on your laptop.

- Your phone must be on the **same Wi-Fi** as the laptop. If that doesn't work (college or office networks often block it), turn on the laptop's **Mobile hotspot** (Windows Settings → Network → Mobile hotspot), join it from the phone, and pick **Laptop hotspot** in the QR panel's dropdown.
- If the page doesn't load on the phone, allow Node.js through Windows Firewall for private networks.
- Demo for the video: phone in your hand on `/#app`, laptop on `http://localhost:3000/business`. Reserve on the phone, accept on the laptop, and the phone updates instantly.

### Install it like an app
- **On the phone:** open the link, then use the browser menu → **Add to Home screen** (Chrome) or Share → **Add to Home Screen** (Safari). It gets the hometown threads icon and opens full-screen without the browser bar.
- **On the laptop (Chrome/Edge):** an **Install on this computer** button appears in the QR panel, or use the install icon in the address bar. It opens in its own window with the computer layout.
- Full app install (offline shell, install prompt) needs **https**, so on a phone it works best with the online version (see Render below). On plain Wi-Fi (`http://`), Add to Home screen still works as a shortcut.


## Seller dashboard and photos (new)

- **Photos**: in the product editor, *Upload photo* takes a JPG, PNG or WebP. The browser shrinks it to 1400 px before sending; the server checks it really is an image, keeps it under `data/uploads/`, and only accepts its own upload paths on products. *Reset demo* deletes uploaded photos.
- **Posts**: the new *Posts* section lets a shop post a photo of a new arrival with a caption and an optional product link. Shoppers see them on the home page under “New at shops near you”.
- **Analytics** on the dashboard: sales and gross profit this month, orders and average order value, a 6-month sales and profit chart, a day-by-day chart, a map of the Pune areas customers order from (with the 5 km Flash ring), top products with margin and reorder hints, sales by category, busiest hours, nearby searches, and *Download report* (CSV for Excel or Google Sheets).
- **Profit** uses each product’s cost price, which only the shop sees (it is never sent to shoppers). Sample products come with a sample cost price.
- Past sales are **sample data** built from each shop’s typical day; orders placed on the site are added live. The dashboard says so.

## More for shoppers (new)

- **Shareable links and a working back button**: every page has its own address, for example `#/p/p8` for a product, `#/shop/kalaniketan` for a shop, `#/s?q=saree` for a search, `#/plan`, `#/me`. Browser back and forward work.
- **Share** on products and shops, plus *Share list with family* on Saved. It opens the phone's share sheet, or copies the link. A shared list opens as “Priya’s picks” (`#/list/p8,p21?n=Priya`).
- **Voice search** (mic in the search bar, Indian English) in Chrome and Edge. The browser asks for the microphone.
- **Search suggestions** as you type: matching products with photo and price, types and shops. With an empty box: your recent searches and what's trending nearby.
- **Follow shops**: followed shops' new-arrival posts come first on the home page, and you get an alert when they post something new.
- **Occasion planner** (`#/plan`, also a tab on phones): pick the occasion (wedding, sangeet, puja, office party, interview, dinner date), how many women, men and kids, a budget and *today* or any day. It picks an in-stock outfit for each person, in your size when it can. You can swap any pick, add everything to the cart in one tap, or send the looks to family.
- **Account page** (`#/me`): orders, saved items, sizes, back-in-stock alerts, shops you follow, recently viewed and sign out. On phones the bottom bar is Home, Explore, Plan, Orders, You.

## Real maps and the simulator (new)

- **Real street maps** (Leaflet + OpenStreetMap) on the seller's customer map, the seller's *Live deliveries* map, the shopper's order tracking and *Shops near you*. Leaflet is served from `node_modules` at `/vendor/leaflet/`; the map tiles load from `tile.openstreetmap.org`, so they need internet. Without it, the drawn maps show instead. For a real launch, switch to a tile provider with an agreement (OpenStreetMap's own tile servers are for light use only).
- **Real road routes**: `public/routes.json` holds 48 road routes, saved once from the public OSRM router using OpenStreetMap data. Each one runs from a shop to the demo address (Deccan Gymkhana) or to one of that shop's 5 nearest neighbourhoods. Only public shop and area locations were sent, never a shopper's location. If a shopper uses *Use my location*, their rider follows a straight dashed line instead.
- **Order simulator** (seller dashboard → *Live deliveries & demo simulator*):
  - *Sample shoppers order*: an order from a sample shopper every 20–40 seconds, using real stock.
  - *Run my orders automatically*: accept, pack, hand to a rider and deliver. The rider drives the real road route in about a minute.
  - *Run every shop's orders*: orders from the shopping site move on their own too, which is handy for the video.
- **Rider simulator for shoppers**: on the tracking page, *Watch it arrive (demo)* fast-forwards your own order, and the countdown follows the rider.
- *Reset demo* switches the simulator off. With `DEMO_RESET=off`, the simulator is off too.
- API: `POST /api/sim` (shop, `{orders, auto, all}`), `POST /api/orders/:id/demo-run` (shopper, own order).

## Shopper extras (new)

- 14 more products from the same shops, with openly licensed photos (see the photo credits page).
- **Find my size**: enter chest and jeans size once; every product marks “Your size”.
- **Back-in-stock alerts**: tap “Tell me when M is back” on a sold-out size; when the shop restocks, an alert pops up.
- **Complete the look** (shirt + jeans) and **Twin with your family** (matching festive wear), with *Add all to cart*.
- **Send as a gift**: hides prices in the bag and passes your note to the shop.
- Two more collections: *Sangeet & mehendi* and *Festive kurtas*.

## The older shopping website
The app above is the main product. An earlier Amazon-style website is still at **http://localhost:3000/shop** but isn't linked from the app any more. It works like a big online store, but every item comes from a real nearby shop:

- Search bar with departments, suggestions as you type, and **AI search** ("black shirt size M under 1500" is understood as colour + type + size + budget)
- Filters: department, rating, price, colour, size in stock, store, and sorting
- Product page: size picker with live stock, quantity, **Add to cart / Buy now / Reserve & try**, "compare at other stores" table, ratings, similar items
- Cart with quantities and Save for later; checkout with address and payment choice (UPI, card or cash on delivery; nothing is charged in this prototype). One delivery fee per store.
- Your orders with a live progress tracker, wishlist, browsing history, store pages
- Every store, product and order has **Video call**, **Voice call** and **Chat** buttons

## Real shops and real photos

- **Shops:** eight real clothing shops in Pune, taken from public listings: Kala Niketan, Chirmangal Sarees, Manyavar & Mohey and The Raymond Shop on Laxmi Road, Ethnic Room on FC Road, Pantaloons at SGS Mall (Camp), Ethnic Story in Aundh and Karagiri Studio in Koregaon Park. Names, areas and addresses are real. Map points are approximate, and distances are straight-line from Deccan Gymkhana (411004). **Directions** opens Google Maps for the shop.
- **Sample data:** stock, prices, ratings, sales and the store PIN are made up for the demo. The shops have not joined this app, so calls and chats reach the demo store portal, not the real shop.
- **Photos:** every product and street photo is a real photograph under an open licence (Creative Commons or public domain), from Wikimedia Commons and Flickr (found through Openverse). They live in `public/img/`. Who took each one and its licence are listed in `public/img/credits.json` and on the website's **Photo credits** page (`/shop#/credits`). Keep that page if you publish the site, because most CC licences require credit. Street photos show the shop's area, not the shop front.
- Products a store adds itself in the portal still get the drawn garment picture.

## Voice and video calls
1. Store side: open the **seller centre** (`/business`, PIN 1234) and leave it open. The **Calls** section shows the call log and missed calls.
2. Shopper side: on the website or phone app, tap **Video call** or **Call** on a store or product.
3. The store's page rings with **Accept / Voice only / Decline**. During the call: mute, camera on/off, end.

Things to know:
- Browsers only allow the camera and microphone on `localhost` or **https**. On the laptop use `http://localhost:3000`. On a phone, use the **secure** link in the QR panel (`https://<laptop-ip>:3443`). The phone will warn about the certificate once (it's made on your laptop): tap *Advanced → Proceed*. Or use the online (Render) version, which is https already.
- Try it with two devices or two browser windows (one as shopper, one as the store). Use headphones if both are in the same room to avoid echo.
- Calls go straight between the two devices. That works on the same Wi-Fi and most home networks. Some strict networks (offices, some mobile data) need a relay ("TURN server"); add one with the `ICE_SERVERS` environment variable, e.g. `[{"urls":"turn:your.server:3478","username":"u","credential":"p"}]`.
- If nobody answers within 40 seconds, it's logged as a missed call for the store.

## Put it online (free) with Render

1. Push this folder to a GitHub repository. `data/` and `node_modules/` are ignored.
2. On render.com, choose **New → Blueprint** and pick the repository. `render.yaml` fills in the settings below, makes a random `SECRET`, and asks you for `DEMO_PIN` and `PUBLIC_URL`. Or create a **New → Web Service** by hand.
3. Settings: Build command `npm install`, Start command `npm start`, environment variable `NODE_VERSION` = `22`.
4. Set `PUBLIC_URL` to your Render address (e.g. `https://hometown-threads.onrender.com`) so the QR code points there. Optional environment variables: `SECRET` (any long random text, keeps people signed in across restarts), `DEMO_PIN`, `DEMO_RESET=off` (so visitors to a public site can't wipe the data).

On Render's free plan the database file resets when the service restarts or redeploys. That's fine for a demo. For real use, attach a persistent disk and set `DATA_DIR` to it, or move to PostgreSQL.

## Deploy on AWS (Elastic Beanstalk)

1. In the AWS console open **Elastic Beanstalk → Create application**.
2. Environment tier **Web server**, platform **Node.js**, branch **Node.js 22 running on 64bit Amazon Linux 2023**.
3. Application code: **Upload your code** and pick `hometown-threads-aws.zip` (the project files with `package.json` at the top of the zip, no `node_modules` or `data`).
4. Presets: **Single instance (free tier eligible)**. Finish the wizard (create the service role and EC2 instance profile it offers).
5. Open the `...elasticbeanstalk.com` link when the health turns green.

`.ebextensions/hometown.config` turns the local self-signed HTTPS port off and keeps Reset demo on; `.platform/nginx/conf.d/hometown.conf` allows photo uploads and long-lived live updates.
The `elasticbeanstalk.com` address is plain **http**, so browsers block the camera and mic there: voice and video calls need HTTPS (a custom domain with a certificate on a load-balanced environment, or CloudFront in front). Data lives in SQLite on the instance and starts over on each new deploy.

## Tests

```powershell
npm test
```

The tests use a throwaway database. They check sign-in, stock locking and overselling, order status rules, store permissions, product validation and the assistant.

## API

| Method | Path | Who | What |
|---|---|---|---|
| POST | `/api/auth/shopper` | anyone | `{name}` → shopper token |
| POST | `/api/auth/merchant` | store | `{storeId, pin}` → store token |
| GET | `/api/state` | anyone | stores, products, plus your own orders and messages |
| GET | `/api/search?q=` | anyone | natural-language product search |
| POST | `/api/assistant` | anyone | `{q}` → understood filters + in-stock matches, closest first |
| POST | `/api/orders` | shopper | `{type: reserve or order, productId, size, hold, pay}` |
| PATCH | `/api/orders/:id` | store | `{status}`: held, packed, out, done or cancel |
| POST | `/api/products` | store | add a product |
| PATCH | `/api/products/:id` | store | edit price, cost price, stock, photo, visibility |
| POST | `/api/uploads` | store | raw JPG, PNG or WebP body (3 MB max) → `{url}` |
| POST | `/api/posts` | store | `{img, text, productId}` → new-arrival post on the home page |
| DELETE | `/api/posts/:id` | store | remove one of your posts |
| POST | `/api/stores/:id/messages` | both | chat between shopper and store |
| POST | `/api/checkout` | shopper | `{items:[{productId,size,qty}], pay}` → order ids; all stock locked in one go |
| POST | `/api/calls` | shopper | `{storeId, kind: audio or video}` → rings the store |
| POST | `/api/calls/:id/signal` | both sides | accept, decline, offer, answer, ice, end |
| POST | `/api/events/ticket` | anyone | one-time ticket so the live stream knows who is listening |
| GET | `/api/events?ticket=` | anyone | live update stream (and incoming calls) |
| POST | `/api/admin/reset` | demo | restore sample data (off with `DEMO_RESET=off`) |

Send the shopper token as `Authorization: Bearer <token>` and the store token as `X-Merchant-Token: <token>`.

## Project layout

```
server/index.js   API routes, sign-in, order rules, live events
server/db.js      database schema and sample Pune stores/products
public/index.html shopping site (/) + seller centre (/business), one page
public/shop.html  the shopping website
public/common.js  shared icons, garment drawings, API and live-stream helpers
public/call.js    voice & video calling screen
public/intent.js  plain-language search parser (used by browser and server)
public/manifest.webmanifest, public/sw.js, public/icons/   installable app (PWA)
tests/            API tests
```

## Next steps toward production
- Flutter shopper app using the same API
- PostgreSQL + PostGIS for "stores within 5 km" across a whole city
- LLM-based assistant returning the same filters as `intent.js`
- Real payments (UPI gateway), rider partner integration, push/WhatsApp notifications
- Product photo upload
