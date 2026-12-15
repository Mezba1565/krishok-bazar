// SMS commands, so a farmer with a basic phone can list and manage produce without the website.
// Works in English or Bangla words, with English or Bangla digits. Replies are short Banglish
// (plain ASCII fits 160 characters per SMS; Bangla script costs 2-3 times more).
//
//   LIST tomato 50 40     (বিক্রি টমেটো ৫০ ৪০)  list 50 kg of tomato at Tk 40/kg
//   PRICE 23 42           (দাম ২৩ ৪২)            change listing 23's price
//   STOCK 23 30           (মজুদ ২৩ ৩০)           set listing 23's stock in kg
//   STOP 23 / START 23    (বন্ধ ২৩ / চালু ২৩)    pause or resume listing 23
//   MY                    (আমার)                 my active listings
//   RATE tomato           (দর টমেটো)             today's fair band and market price
//   HELP                  (সাহায্য)
import { getSettings } from './db.js';
import { HttpError } from './errors.js';
import { breakdown, toPaisa, toTaka } from './pricing.js';
import { createListing, updateListing } from './listings.js';
import { digits } from './otp.js';
import { sendSms } from './sms.js';

const WORDS = {
  list: ['list', 'sell', 'বিক্রি', 'বিক্রয়'],
  price: ['price', 'dam', 'দাম'],
  stock: ['stock', 'qty', 'মজুদ', 'মজুত'],
  stop: ['stop', 'pause', 'বন্ধ'],
  start: ['start', 'resume', 'চালু'],
  my: ['my', 'amar', 'আমার'],
  rate: ['rate', 'dor', 'দর'],
  help: ['help', 'sahajjo', 'সাহায্য'],
};
const COMMAND = Object.fromEntries(Object.entries(WORDS).flatMap(([cmd, ws]) => ws.map(w => [w, cmd])));

const HELP = 'Krishok Bazar SMS: LIST fosol kg dam (LIST tomato 50 40) | PRICE id dam | STOCK id kg | STOP id | START id | MY | RATE fosol';

const tk = paisa => `Tk${toTaka(paisa)}`;
const num = v => {
  const n = Number(digits(v));
  return v !== undefined && v !== '' && Number.isFinite(n) ? n : NaN;
};

// Crop by English or Bangla name, spaces optional, or a unique start of 3+ letters ("tom" -> Tomato).
export function findCrop(db, name) {
  const key = String(name || '').toLowerCase().replace(/\s+/g, '');
  if (!key) return null;
  const crops = db.prepare('SELECT * FROM crops').all();
  const names = c => [c.name_en, c.name_bn].map(n => n.toLowerCase().replace(/\s+/g, ''));
  const exact = crops.find(c => names(c).includes(key));
  if (exact) return exact;
  if (key.length < 3) return null;
  const starts = crops.filter(c => names(c).some(n => n.startsWith(key)));
  return starts.length === 1 ? starts[0] : null;
}

function errorText(err, crop) {
  switch (err.code) {
    case 'below_band':
    case 'above_band':
      return `${crop ? crop.name_en : 'Ei fosol'} er dam Tk${err.extra.min}-${err.extra.max} er moddhe din. Eta fair price er niyom.`;
    case 'invalid_quantity': return 'Kg thik nei. 1 theke 100000 er moddhe din.';
    case 'invalid_price': return 'Dam thik nei. Taka per kg e shudhu number din.';
    case 'not_found': return 'Ei ID te apnar kono listing nei. MY likhe ID dekhun.';
    default: return 'Kaj hoyni. HELP likhe niyom dekhun.';
  }
}

// Runs one SMS from `phone`. Returns { ok, reply } and sends the reply by SMS.
export async function handleSms(db, phone, text) {
  const raw = String(text || '').trim().slice(0, 300);
  const out = runCommand(db, phone, raw);
  db.prepare('INSERT INTO sms_log (phone, text, reply, ok) VALUES (?, ?, ?, ?)').run(phone, raw, out.reply, out.ok ? 1 : 0);
  await sendSms(phone, out.reply);
  return out;
}

function runCommand(db, phone, raw) {
  const user = db.prepare("SELECT * FROM users WHERE phone = ? AND role = 'farmer'").get(phone);
  if (!user) return { ok: false, reply: 'Ei number e kono krishok account nei. Website e register korun ba hub agent er sathe kotha bolun.' };
  if (!user.phone_verified) return { ok: false, reply: 'Apnar number ekhono jachai hoyni. Website e login kore phone code din.' };

  const parts = raw.split(/\s+/).filter(Boolean);
  const cmd = COMMAND[(parts[0] || '').toLowerCase()];
  const args = parts.slice(1);
  let crop = null;
  try {
    switch (cmd) {
      case 'list': {
        if (args.length < 3) return { ok: false, reply: 'Likhun: LIST fosol kg dam. Jemon: LIST tomato 50 40' };
        const price = num(args.at(-1));
        const kg = num(args.at(-2));
        crop = findCrop(db, args.slice(0, -2).join(' '));
        if (!crop) return { ok: false, reply: `Fosol "${args.slice(0, -2).join(' ')}" paoa jayni. Jemon: LIST tomato 50 40` };
        if (!Number.isFinite(price)) throw new HttpError(400, 'invalid_price');
        const p = createListing(db, user, { cropId: crop.id, price: toPaisa(price), quantityKg: kg, via: 'sms' });
        const hidden = user.verified ? '' : ' Admin verify korle bazare dekhabe.';
        return { ok: true, reply: `${crop.name_en} ${p.quantityKg}kg Tk${p.price.farmerPrice}/kg list hoyeche (ID ${p.id}). Kreta dibe Tk${p.price.unitPrice}/kg.${hidden}` };
      }
      case 'price': {
        const [id, price] = [num(args[0]), num(args[1])];
        if (!Number.isInteger(id) || !Number.isFinite(price)) return { ok: false, reply: 'Likhun: PRICE id dam. Jemon: PRICE 23 42' };
        crop = cropOf(db, id, user.id);
        const p = updateListing(db, user, id, { price: toPaisa(price) }, 'sms');
        return { ok: true, reply: `ID ${p.id} ${p.crop.nameEn} er dam ekhon Tk${p.price.farmerPrice}/kg. Kreta dibe Tk${p.price.unitPrice}/kg.` };
      }
      case 'stock': {
        const [id, kg] = [num(args[0]), num(args[1])];
        if (!Number.isInteger(id) || !Number.isFinite(kg)) return { ok: false, reply: 'Likhun: STOCK id kg. Jemon: STOCK 23 30' };
        const p = updateListing(db, user, id, { quantityKg: kg }, 'sms');
        return { ok: true, reply: `ID ${p.id} ${p.crop.nameEn} er stock ekhon ${p.quantityKg}kg.` };
      }
      case 'stop':
      case 'start': {
        const id = num(args[0]);
        if (!Number.isInteger(id)) return { ok: false, reply: `Likhun: ${cmd.toUpperCase()} id. Jemon: ${cmd.toUpperCase()} 23` };
        const p = updateListing(db, user, id, { status: cmd === 'stop' ? 'paused' : 'active' }, 'sms');
        return { ok: true, reply: `ID ${p.id} ${p.crop.nameEn} ${cmd === 'stop' ? 'bondho kora holo' : 'abar chalu holo'}.` };
      }
      case 'my': {
        const rows = db.prepare(`
          SELECT p.id, p.price, p.quantity_kg, c.name_en FROM products p JOIN crops c ON c.id = p.crop_id
          WHERE p.farmer_id = ? AND p.status = 'active' AND p.quantity_kg > 0 ORDER BY p.id DESC LIMIT 6`).all(user.id);
        if (!rows.length) return { ok: true, reply: 'Apnar kono chalu listing nei. LIST tomato 50 40 likhe shuru korun.' };
        return { ok: true, reply: rows.map(r => `ID ${r.id} ${r.name_en} ${r.quantity_kg}kg ${tk(r.price)}`).join('; ') };
      }
      case 'rate': {
        crop = findCrop(db, args.join(' '));
        if (!crop) return { ok: false, reply: 'Likhun: RATE fosol. Jemon: RATE tomato' };
        const s = getSettings(db);
        const atMax = breakdown(crop.band_max, s).unitPrice;
        return { ok: true, reply: `${crop.name_en}: apnar dam ${tk(crop.band_min)}-${tk(crop.band_max)}/kg. Mathe dor ${tk(crop.farm_gate_ref)}, Dhaka retail ${tk(crop.retail_ref)}. Kreta sorbochcho dibe ${tk(atMax)}.` };
      }
      case 'help':
        return { ok: true, reply: HELP };
      default:
        return { ok: false, reply: HELP };
    }
  } catch (err) {
    if (err instanceof HttpError) return { ok: false, reply: errorText(err, crop) };
    throw err;
  }
}

function cropOf(db, productId, farmerId) {
  return db.prepare('SELECT c.* FROM products p JOIN crops c ON c.id = p.crop_id WHERE p.id = ? AND p.farmer_id = ?').get(productId, farmerId) || null;
}
