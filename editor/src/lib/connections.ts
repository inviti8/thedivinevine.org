// The settings the running site needs (docs/OPERATIONS.md "Secrets"): what each
// one is, where its value comes from, and what a right value looks like. The
// wording here is what the owner reads; the steps match the runbook, which is
// where the fuller explanation lives.

export interface Connection {
  /** The setting's name on the site. Must be one the Rust side allows (fly.rs SETTINGS). */
  name: string;
  title: string;
  /** One sentence: what the site uses it for. */
  purpose: string;
  /** False for addresses and the like, which can be typed in view. */
  secret: boolean;
  /** Where to get a new value, one click per step. */
  steps: string[];
  /** What happens to the shop when this is replaced. */
  effect: string;
  /** How to see for yourself that the new value works. */
  proof: string;
  /** Shown with a button that makes a value instead of asking for one. */
  generated?: boolean;
  /** The problem with a value, or null when it looks right. */
  check: (value: string) => string | null;
  /** Something to be sure about before going ahead, for a value that is allowed but unusual. */
  caution?: (value: string) => string | null;
}

const email = (v: string) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : 'That is not an email address.');

export const CONNECTIONS: Connection[] = [
  {
    name: 'STRIPE_SECRET_KEY',
    title: 'Stripe: secret key',
    purpose: 'Lets the site open Stripe’s payment page for an order or a paid booking.',
    secret: true,
    steps: [
      'Sign in to Stripe and open dashboard.stripe.com/apikeys.',
      'Check the switch at the top says live mode, not sandbox. The real shop uses live.',
      'Find the key the site uses, open the “⋯” menu on its row and choose “Rotate key”.',
      'Under “Expiration” pick a time about an hour from now (not “Now”), so the old key keeps working until this is done.',
      'Click “Rotate API key”. The new key is shown once only. Click it to copy it, then paste it below.',
      'Afterwards, back in Stripe: in “Add a note” write that it is for the site, and click “Rotate”.',
    ],
    effect: 'The site restarts, which takes under a minute. Payments carry on.',
    proof: 'Put something in the basket on the site and press Checkout. Stripe’s payment page opening is the proof; there is no need to pay.',
    check: (v) =>
      /^pk_/.test(v) ? 'That is the publishable key (it starts with pk_). The site needs the secret key, which starts with sk_.'
      : /^whsec_/.test(v) ? 'That is a webhook signing secret. It goes under “Stripe: webhook secret”.'
      : /^(sk|rk)_(live|test)_[A-Za-z0-9]{10,}$/.test(v) ? null
      : 'A Stripe secret key starts with sk_live_ (or rk_live_). Copy it again from Stripe.',
    caution: (v) => (/^(sk|rk)_test_/.test(v) ? 'This is a sandbox key: with it the shop takes no real payments. Only go ahead if the shop is meant to be in test.' : null),
  },
  {
    name: 'STRIPE_WEBHOOK_SECRET',
    title: 'Stripe: webhook secret',
    purpose: 'Proves that a “payment succeeded” message really came from Stripe. Without it, orders are paid but never marked paid and no emails go out.',
    secret: true,
    steps: [
      'Sign in to Stripe and open dashboard.stripe.com/webhooks. Check it says live mode.',
      'Click the destination whose address ends in /api/webhook.',
      'To replace the secret: open the “⋯” menu and choose “Roll secret”. Choose to keep the old one valid for a day rather than ending it at once.',
      'Reveal the new signing secret (it starts with whsec_), copy it and paste it below.',
    ],
    effect: 'The site restarts, which takes under a minute.',
    proof: 'In Stripe, the destination’s “Event deliveries” tab shows success for the next payment. An older delivery can be sent again with “Resend”.',
    check: (v) => (/^whsec_[A-Za-z0-9+/=_-]{10,}$/.test(v) ? null : 'A webhook signing secret starts with whsec_. Copy it again from Stripe.'),
  },
  {
    name: 'FORWARD_EMAIL_PASSWORD',
    title: 'Email: sending password',
    purpose: 'Lets the site send order, booking and newsletter emails as the shop’s sending address.',
    secret: true,
    steps: [
      'Sign in at forwardemail.net.',
      'Go to My Account, then Domains, choose the shop’s domain, then Aliases.',
      'Find the address the site sends from (see “Email: sending address” on this screen).',
      'Click “Generate Password” next to it. The password is shown once. Copy it and paste it below straight away.',
    ],
    effect: 'The old password stops working when the new one is made, so do both steps without a pause, at a quiet time. An email the site tries to send in between is lost.',
    proof: 'Send a message through the site’s contact form. It should arrive in the owner’s inbox.',
    check: (v) => (v.length < 8 ? 'That is too short to be a generated password.' : /\s/.test(v) ? 'A generated password has no spaces. Copy it again.' : null),
  },
  {
    name: 'EMAIL_FROM',
    title: 'Email: sending address',
    purpose: 'The address the site’s emails come from. It must be an address that exists in Forward Email, and the sending password must be that address’s password.',
    secret: false,
    steps: ['Type the address. If it is a different address from before, replace the sending password too, with the password generated for this address.'],
    effect: 'The site restarts, which takes under a minute.',
    proof: 'Send a message through the site’s contact form and check which address it comes from.',
    check: email,
  },
  {
    name: 'OWNER_EMAIL',
    title: 'Where notices are sent',
    purpose: 'The inbox that gets a message for every order, booking request and contact form.',
    secret: false,
    steps: ['Type the address.'],
    effect: 'The site restarts, which takes under a minute.',
    proof: 'Send a message through the site’s contact form. It should arrive at this address.',
    check: email,
  },
  {
    name: 'OWNER_ICS_URL',
    title: 'Calendar: busy times',
    purpose: 'The private link to the calendar that blocks out times on the booking page.',
    secret: true,
    steps: [
      'On the iPhone or Mac, open Calendar and find the calendar that holds the busy times.',
      'Open its sharing settings and turn on “Public Calendar”.',
      'Copy the link it shows and paste it below.',
    ],
    effect: 'The site restarts, which takes under a minute. Times already booked are not affected.',
    proof: 'Add a test event to that calendar, wait five minutes, and check that the time is no longer offered on the booking page.',
    check: (v) => (/^(https|webcal):\/\/\S+$/.test(v) ? null : 'A calendar link starts with webcal:// or https://. Copy it again.'),
  },
  {
    name: 'SIGNING_SECRET',
    title: 'Link protection',
    purpose: 'A long random value that stops anyone forging the links in booking and newsletter emails. Nobody needs to know it.',
    secret: true,
    generated: true,
    steps: ['There is nothing to copy from anywhere. The button below makes a new value.'],
    effect: 'Every link in emails already sent stops working: “manage your booking”, the confirm and decline links, and newsletter confirm and unsubscribe links. Bookings themselves stay. Only do this if the old value may have been seen by someone else.',
    proof: 'Sign up to the newsletter with your own address. The confirm link in the email should work.',
    check: (v) => (v.length >= 32 ? null : 'It needs at least 32 characters.'),
  },
];

/** A fresh value for a generated setting: 48 random bytes, written with letters, digits, - and _. */
export function generateSecret(random: (bytes: Uint8Array) => void = (b) => crypto.getRandomValues(b)): string {
  const bytes = new Uint8Array(48);
  random(bytes);
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The value as it will be stored: without the spaces and line breaks a copy often picks up. */
export const tidy = (value: string) => value.trim();

/** "20 December 2026" for the date Fly gives, or null when it gives none. */
export function changedOn(iso: string | null): string | null {
  if (!iso) return null;
  const when = new Date(iso);
  return Number.isNaN(when.getTime()) ? null : when.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}
