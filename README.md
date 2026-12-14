# Krishok Bazar (কৃষক বাজার)

Farmer-to-city fair price marketplace for Bangladesh. Farmers list their produce at their own price, city buyers order directly, and every taka of the price is shown: what the farmer gets, what transport costs, and the platform fee. No syndicate in the middle.

![Home page](docs/home.png)

## Why

A vegetable changes hands 5-6 times between a farm and a Dhaka kitchen. CPD's 2026 study found farm-gate to retail prices rising 10% to 116% (green chilli +116%, rice +100%, onion +87%). Krishok Bazar cuts the chain to **farmer -> district hub -> city buyer**.

## What works now (Phase 1 MVP)

| Who | What they can do |
| --- | --- |
| Buyer (ক্রেতা) | Browse and filter produce, see each price breakdown and savings vs. Dhaka retail, cart, cash-on-delivery order, track and cancel orders |
| Farmer (কৃষক) | List crops at their own price with a live preview of the buyer price, edit price/stock, pause listings, see orders and earnings |
| Admin / hub | Verify farmers, move orders through the hub (confirmed -> picked up -> delivered), set fair price bands per crop, set fee and transport cost, read the audit log |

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
npm test           # 16 automated tests
npm run seed       # wipe the database and load fresh demo data
```

Demo logins:

| Role | Phone | Password |
| --- | --- | --- |
| Buyer | 01900000001 | demo1234 |
| Farmer | 01800000001 | demo1234 |
| Admin | 01700000000 | admin1234 |

Reference market prices in the demo data are sample values. Phase 2 imports DAM's daily market prices.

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
  routes/          auth, market (public), farmer, orders (buyer), admin
public/            pages: index, login, register, farmer, orders, admin, about
test/              pricing.test.js, api.test.js
```

## Roadmap

| Phase | When | Main work |
| --- | --- | --- |
| 1. MVP | Month 1-2 | This website (done) |
| 2. Pilot | Month 3-5 | Dhaka + 2-3 districts, bKash/Nagad escrow, SMS OTP, hub agent + rider app, DAM daily price import, collusion alerts |
| 3. Smart | Month 6-12 | PWA mobile app, Bangla voice/SMS listing, ML demand forecast and auto price bands, co-op accounts, ratings |
| 4. Ecosystem | Year 2 | B2B subscriptions, cold storage partners, farmer credit and crop insurance, open price data API |

## Screenshots

| Farmer dashboard | Admin: fair price bands |
| --- | --- |
| ![Farmer](docs/farmer.png) | ![Bands](docs/admin-bands.png) |
| Cart with price breakdown | Buyer orders |
| ![Cart](docs/cart.png) | ![Orders](docs/orders.png) |

## License

MIT
