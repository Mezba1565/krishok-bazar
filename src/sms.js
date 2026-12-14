// SMS sending behind one small interface, so a real gateway can be plugged in for the pilot.
// SMS_PROVIDER=console (default): messages are printed and kept in `outbox` (dev, demo, tests).
// A real gateway goes in PROVIDERS with the same send(phone, text) shape.

export const outbox = [];

const PROVIDERS = {
  console: {
    async send(phone, text) {
      outbox.push({ phone, text, at: new Date().toISOString() });
      if (outbox.length > 200) outbox.shift();
      if (!globalThis.KB_DEMO && process.env.NODE_ENV !== 'test') console.log(`[sms to ${phone}] ${text}`);
      return { ok: true };
    },
  },
};

export function smsProvider() {
  return process.env.SMS_PROVIDER || 'console';
}

// True when codes are not really sent, so the API may show them on screen.
export function smsIsSimulated() {
  return smsProvider() === 'console';
}

export async function sendSms(phone, text) {
  const provider = PROVIDERS[smsProvider()];
  if (!provider) throw new Error(`SMS provider "${smsProvider()}" is not set up`);
  return provider.send(phone, text);
}
