# Krishok Bazar (কৃষক বাজার)

Farmer-to-city fair price marketplace for Bangladesh. Farmers list their produce at their own price, city buyers order directly, and every taka of the price is shown: what the farmer gets, what transport costs, and the platform fee. No syndicate in the middle.

![Home page](docs/home.png)

## Why

A vegetable changes hands 5-6 times between a farm and a Dhaka kitchen. CPD's 2026 study found farm-gate to retail prices rising 10% to 116% (green chilli +116%, rice +100%, onion +87%). Krishok Bazar cuts the chain to **farmer -> district hub -> city buyer**.

## What works now (Phase 1 MVP + Phase 2 pilot + Phase 3 smart features)

| Who | What they can do |
| --- | --- |
| Buyer (ক্রেতা) | Check phone by SMS code, browse and filter produce, see each price breakdown and savings vs. Dhaka retail, pay cash on delivery or bKash/Nagad (held in escrow), get a 4-digit delivery code, track and cancel orders, see refunds |
| Farmer (কৃষক) | List crops at their own price with a live preview of the buyer price, edit price/stock, pause listings, see orders, accepted kg, earnings and payouts |
| Hub agent (হাব এজেন্ট) | Weigh and check each line at pickup (accepted kg + reason), deliver only with the buyer's code. A district agent sees only their district's farmers |
| Admin | Verify farmers, confirm or cancel orders, set fair price bands, import DAM daily market prices (CSV) and apply suggested bands, review collusion alerts, pay farmer payouts, add hub agents, set fee and transport cost, read the audit log |

### Phase 2 pilot features

- **Escrow payments**: bKash/Nagad money is held until delivery. Short weight at the hub refunds the difference; a cancelled order refunds everything. The farmer is paid only for accepted kg. Payment runs on a sandbox provider until merchant accounts exist (`PAYMENT_MODE=sandbox`).
- **Phone OTP**: buyers must check their phone before ordering. SMS goes to the console in development, and the demo shows the code on screen (`SMS_PROVIDER=console`).
- **Hub check and delivery code**: every line is weighed at the district hub; delivery needs the 4-digit code the buyer got by SMS (5 tries per hour per order). Codes typed with Bangla digits work.
- **Payout ledger**: one payout per farmer per delivered order; admin marks it sent with method and transaction ID.
- **DAM market prices**: admin pastes or uploads `date,crop,farm_gate,retail` CSV (sample: `docs/sample-dam-prices.csv`); the latest price becomes the reference and a band is suggested (min 90% of farm gate, max so the buyer still pays at most 90% of retail).
- **Collusion alerts**: 3+ farmers of one district raising the same crop 15%+ within 24 hours, or 80%+ of a crop's listings sitting at the band maximum.

### Phase 3 smart features

- **Ratings and reviews**: only the buyer of a delivered line can rate it (1-5 stars + comment), once. Ratings show on product cards and on a public farmer profile (`/profile?id=`). Admin can hide abusive reviews; they are kept for the record.
- **SMS listing for basic phones**: a farmer texts `LIST tomato 50 40` (or `বিক্রি টমেটো ৫০ ৪০`), `PRICE id dam`, `STOCK id kg`, `STOP id`, `START id`, `MY`, `RATE fosol`. Same fair price band rules as the website. The gateway calls `POST /api/sms/inbound` with JSON `{from, text}` and header `X-SMS-Secret` = `SMS_INBOUND_SECRET` (the webhook is off without it). Admin can try commands in the SMS tab.
- **Demand forecast**: next 7 days' demand per crop from the last 8 weeks of orders (Holt's linear smoothing), compared with listed stock. Farmers see it on their dashboard, admin in the forecast tab (`GET /api/forecast`).
- **Installable app (PWA)**: web app manifest, icons, service worker (pages and assets cached, `/api` never cached), offline page, and an install button when the browser offers it.

### Anti-syndicate rules (enforced in code)

- **Fair price band** per crop: a listing above or below the band is refused (`src/pricing.js`). Narrowing a band pauses listings that fall outside it.
- **Transparent price**: buyer price = farmer price + transport per kg + fixed % platform fee. Shown on every product and stored on every order line, so it never changes later.
- **Anti-hoarding limit**: one buyer can buy at most N kg of a crop in 24 hours (N per crop), so middlemen cannot buy up stock to resell.
- **Verified farmers only**: new farmer accounts (with NID last 4 digits) stay hidden from the market until an admin verifies them.
- **Audit log** for every price change, band change, verification and order step.

## Run it

Needs **Node.js 22.13 or newer** (no separate database to install; it uses Node's built-in SQLite).

```bash
npm install
npm start          # http://localhost:3000, demo data is added on the first run
npm test           # 27 automated tests
npm run seed       # wipe the database and load fresh demo data
```

Demo logins:

| Role | Phone | Password |
| --- | --- | --- |
| Buyer | 01900000001 | demo1234 |
| Farmer | 01800000001 | demo1234 |
| Hub agent (all districts + delivery) | 01600000000 | demo1234 |
| Hub agent (Bogura only) | 01600000001 | demo1234 |
| Admin | 01700000000 | admin1234 |

Reference market prices in the demo data are sample values until you import DAM prices in the admin panel.

Settings by environment variable: `PORT` (3000), `DB_FILE`, `SEED_DEMO=0` (no demo data), `PAYMENT_MODE` (only `sandbox` for now), `SMS_PROVIDER` (only `console` for now), `SMS_INBOUND_SECRET` (turns on the SMS webhook), `NODE_ENV=production` (secure cookie).

Demo data includes 8 weeks of past orders from two other buyers (so the forecast and ratings have something to show); those numbers are made up.

## Browser demo

`demo/` builds a version that runs entirely in the browser: the same server code answers `/api` calls inside the page, on sql.js, and the pages switch by URL hash. Data stays in that browser's localStorage.

```bash
cd demo && npm install && npm run build   # output in demo/dist
```

## Tech

- Node.js + Express 5, `node:sqlite` (one file at `data/krishok-bazar.db`)
- Plain HTML/CSS/JS frontend in Bangla, no build step
- Money stored as integer paisa; scrypt password hashing; httpOnly session cookie (only its hash is stored); JSON-only writes block CSRF; strict Content Security Policy; login rate limit
- Tests: `node:test` (pricing rules + end-to-end API)

```
src/
  server.js        start the server
  app.js           Express app, security headers, routes
  db.js            schema, settings, transactions, audit log
  pricing.js       fair price engine (band, breakdown, daily limit)
  auth.js          passwords, sessions, roles
  seed.js          demo data
  otp.js, sms.js   phone codes and the SMS adapter
  payments.js      escrow payment adapter (sandbox)
  alerts.js        price history and collusion alerts
  marketPrices.js  DAM CSV import and suggested bands
  listings.js      create/change a listing (shared by web and SMS)
  smsCommands.js   farmer SMS commands
  forecast.js      demand forecast
  routes/          auth, market (public), farmer, orders (buyer), payments, hub, sms, admin
public/            pages: index, login, register, verify, farmer, orders, pay, hub, profile, admin, about, offline
                   + manifest.webmanifest, sw.js, icons/
test/              pricing.test.js, api.test.js, phase2.test.js, phase3.test.js
```

## Roadmap

| Phase | When | Main work |
| --- | --- | --- |
| 1. MVP | Month 1-2 | This website (done) |
| 2. Pilot | Month 3-5 | Dhaka + 2-3 districts, bKash/Nagad escrow, SMS OTP, hub agent page, DAM daily price import, collusion alerts (software built; real bKash/Nagad/SMS accounts still needed) |
| 3. Smart | Month 6-12 | PWA mobile app, SMS listing, demand forecast, ratings (built); Bangla voice (IVR) listing, auto price bands, co-op accounts (next) |
| 4. Ecosystem | Year 2 | B2B subscriptions, cold storage partners, farmer credit and crop insurance, open price data API |

## Screenshots

| Farmer dashboard | Admin: fair price bands |
| --- | --- |
| ![Farmer](docs/farmer.png) | ![Bands](docs/admin-bands.png) |
| Cart with price breakdown | Buyer orders |
| ![Cart](docs/cart.png) | ![Orders](docs/orders.png) |

## License

MIT
