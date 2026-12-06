/*
 * WhatsApp one-time codes (2-step verification for store customers), sent with Meta's
 * WhatsApp Cloud API: https://developers.facebook.com/docs/whatsapp/cloud-api
 *
 * Settings (.env / Vercel environment variables):
 *   WHATSAPP_TOKEN          required: a permanent System User access token
 *   WHATSAPP_PHONE_ID       required: the "Phone number ID" of the business number that sends
 *   WHATSAPP_OTP_TEMPLATE   optional, default "otp_code": an approved template of category
 *                           AUTHENTICATION with a "Copy code" button
 *   WHATSAPP_OTP_LANG       optional, default "en" (the template's language code)
 *   PHONE_COUNTRY_CODE      optional, default 250 (Rwanda): "0788…" becomes "250788…"
 *   WHATSAPP_VERIFY_TOKEN   for the webhook (Meta › WhatsApp › Configuration › Webhook):
 *                           callback URL https://<site>/api/whatsapp/webhook, any secret word
 *                           here and there; subscribe to "messages"
 *   WHATSAPP_APP_SECRET     the Meta app's secret, to check webhook calls really come from Meta
 *
 * Without WHATSAPP_TOKEN + WHATSAPP_PHONE_ID, codes are not sent and customers sign in with
 * email + password only.
 */

export const whatsappEnabled = () =>
  Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID);

/** "0788 123 456", "+250 788-123-456" → "250788123456" (international digits), or null. */
export function normalizePhone(v) {
  let d = String(v || '').replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = (process.env.PHONE_COUNTRY_CODE || '250') + d.slice(1);
  d = d.replace(/\D/g, '');
  return d.length >= 9 && d.length <= 15 ? d : null;
}

/** "250788123456" → "+250 ••• ••• 456" */
export const maskPhone = (p) => (p ? `+${String(p).slice(0, 3)} ••• ••• ${String(p).slice(-3)}` : '');

/**
 * Sends the 6-digit code with the approved authentication template and returns the message id.
 * Throws NotOnWhatsapp when WhatsApp refuses the number straight away. Often WhatsApp first
 * accepts the message and reports "undeliverable" a few seconds later through the webhook
 * (customers.js marks the code as failed then, and the code screen tells the customer).
 */
export async function sendWhatsappCode(phone, code) {
  const r = await fetch(
    `https://graph.facebook.com/v21.0/${encodeURIComponent(process.env.WHATSAPP_PHONE_ID)}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: phone,
        type: 'template',
        template: {
          name: process.env.WHATSAPP_OTP_TEMPLATE || 'otp_code',
          language: { code: process.env.WHATSAPP_OTP_LANG || 'en' },
          components: [
            { type: 'body', parameters: [{ type: 'text', text: code }] },
            // the "Copy code" button of an authentication template carries the code too
            {
              type: 'button',
              sub_type: 'url',
              index: '0',
              parameters: [{ type: 'text', text: code }],
            },
          ],
        },
      }),
      signal: AbortSignal.timeout(10000),
    },
  );
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const code = j?.error?.code;
    console.error('WhatsApp code not sent', r.status, code, j?.error?.message);
    // 131026: not a WhatsApp number; 131030: not allowed while the app is in test mode; 100: bad number
    if ([131026, 131030, 100].includes(code)) throw new NotOnWhatsapp();
    throw new Error("We couldn't send the WhatsApp code right now. Please try again in a minute.");
  }
  return j?.messages?.[0]?.id || null; // WhatsApp message id: delivery reports (webhook) use it
}

export class NotOnWhatsapp extends Error {
  constructor() {
    super(NOT_ON_WHATSAPP);
    this.notOnWhatsapp = true;
  }
}
export const NOT_ON_WHATSAPP =
  "This number isn't on WhatsApp. Enter a phone number that has WhatsApp to receive your code.";

// Delivery-report errors that mean the number has no WhatsApp account.
export const NO_WHATSAPP_ERRORS = [131026, 131030];
