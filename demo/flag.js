// Runs before any page module: tells them the demo router will start them,
// and gives the Node-only server code a process object and Buffer.
import { Buffer } from './shims/crypto.js';

globalThis.KB_DEMO = true;
globalThis.Buffer = globalThis.Buffer || Buffer;
globalThis.process = globalThis.process || { env: { DB_FILE: ':memory:', SEED_DEMO: '1' }, argv: [] };
