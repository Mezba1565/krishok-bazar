// Entry point: open the database (seed demo data on first run) and start the web server.
import { openDb } from './db.js';
import { createApp } from './app.js';
import { seed, DEMO_USERS } from './seed.js';

const port = Number(process.env.PORT) || 3000;
const db = openDb();

if (process.env.SEED_DEMO !== '0' && seed(db)) {
  console.log('First run: demo data added.');
  console.log(`  Admin : ${DEMO_USERS.admin.phone} / ${DEMO_USERS.admin.password}`);
  console.log(`  Farmer: ${DEMO_USERS.farmer.phone} / ${DEMO_USERS.farmer.password}`);
  console.log(`  Buyer : ${DEMO_USERS.buyer.phone} / ${DEMO_USERS.buyer.password}`);
  console.log(`  Agent : ${DEMO_USERS.agent.phone} / ${DEMO_USERS.agent.password} (hub + delivery)`);
}

createApp(db).listen(port, () => {
  console.log(`Krishok Bazar running at http://localhost:${port}`);
});
