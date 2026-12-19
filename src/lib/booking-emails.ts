// Booking emails (DESIGN.md §7–8). Email is how the owner runs her bookings: every
// message carries a link to the booking's page, and confirmations carry a calendar
// invite. Intake notes are never put in an email; they are shown on the owner's page.
import type { Booking } from './bookings';
import { emailLayout, esc, sendEmail, type Email, type EmailAttachment } from './email';
import type { ServerEnv } from './env';
import { inviteIcs } from './invite';
import type { BookingConfig, ConsultationType } from './site-config';
import { formatWhen } from './tz';

export interface BookingMail {
  env: ServerEnv;
  booking: Booking;
  type: ConsultationType;
  config: BookingConfig;
  /** Signed links to /booking/manage for each side. */
  clientUrl: string;
  ownerUrl: string;
}

const usd = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const small = 'font-size:13px;color:#5a4a3a';

const button = (url: string, label: string) =>
  `<p style="margin:24px 0;text-align:center"><a href="${esc(url)}" style="display:inline-block;padding:12px 28px;background:#c9a24b;color:#0d0a10;text-decoration:none;letter-spacing:.15em;text-transform:uppercase;font-size:13px">${esc(label)}</a></p>`;

const meetingOf = (m: BookingMail) => m.type.meeting ?? m.config.meeting;
const clientWhen = (m: BookingMail, at = m.booking.start) => formatWhen(m.booking.clientTz ?? m.config.timezone, at);
const ownerWhen = (m: BookingMail, at = m.booking.start) => formatWhen(m.config.timezone, at);
const firstName = (m: BookingMail) => m.booking.name.split(/\s+/)[0];
const ref = (m: BookingMail) => m.booking.id.slice(-8).toUpperCase();

function summary(m: BookingMail, when: string) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:16px 0">
<tr><td style="padding:4px 16px 4px 0;${small}">What</td><td style="padding:4px 0"><strong>${esc(m.type.name)}</strong> (${m.type.durationMin} minutes)</td></tr>
<tr><td style="padding:4px 16px 4px 0;${small}">When</td><td style="padding:4px 0"><strong>${esc(when)}</strong></td></tr>
</table>`;
}

function howToJoin(m: BookingMail) {
  const meeting = meetingOf(m);
  const where = meeting.url
    ? `<p>Join here at the time of your session: <a href="${esc(meeting.url)}" style="color:#8a4a7d">${esc(meeting.url)}</a></p>`
    : meeting.format === 'phone'
      ? `<p>We'll call you at the number you gave us.</p>`
      : `<p>We'll send you the details for joining before your session.</p>`;
  return where + (meeting.note ? `<p style="${small}">${esc(meeting.note)}</p>` : '');
}

function invite(m: BookingMail, forOwner: boolean, cancelled = false): EmailAttachment {
  const meeting = meetingOf(m);
  const b = m.booking;
  return {
    filename: 'consultation.ics',
    type: `text/calendar; charset=utf-8; method=${cancelled ? 'CANCEL' : 'PUBLISH'}`,
    content: inviteIcs({
      uid: b.id,
      start: b.start,
      end: b.end,
      sequence: b.sequence + (cancelled ? 1 : 0),
      cancelled,
      title: forOwner ? `${m.type.name}: ${b.name}` : `${m.type.name} with The Divine Vine`,
      description: forOwner
        ? `${b.name} <${b.email}>${b.phone ? `, ${b.phone}` : ''}\nBooking page: ${m.ownerUrl}`
        : `Your consultation with The Divine Vine.\nChange or cancel: ${m.clientUrl}`,
      location: meeting.url || undefined,
      organizerEmail: m.env.emailFrom,
    }),
  };
}

const toClient = (m: BookingMail, msg: Omit<Email, 'to'>) => sendEmail(m.env, { to: m.booking.email, ...msg });

async function toOwner(m: BookingMail, msg: Omit<Email, 'to' | 'replyTo'>) {
  if (!m.env.ownerEmail) {
    console.warn(`[booking ${m.booking.id}] OWNER_EMAIL is not set; no owner email sent`);
    return;
  }
  await sendEmail(m.env, { to: m.env.ownerEmail, replyTo: m.booking.email, ...msg });
}

/** Sends every message, then reports any that failed together. */
async function all(m: BookingMail, sends: Promise<void>[]) {
  const failed = (await Promise.allSettled(sends)).filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed.length) throw new AggregateError(failed.map((f) => f.reason), `booking ${m.booking.id}: an email failed`);
}

const who = (m: BookingMail) =>
  `<p><strong>${esc(m.booking.name)}</strong> &lt;${esc(m.booking.email)}&gt;${m.booking.phone ? `, ${esc(m.booking.phone)}` : ''}</p>`;

/** A request-type booking was asked for: the owner must answer. */
export function sendRequested(m: BookingMail) {
  if (m.env.debug) console.log(`[booking:debug] owner link for ${m.booking.id}: ${m.ownerUrl}`);
  return all(m, [
    toClient(m, {
      subject: `We received your request — ${m.type.name}`,
      html: emailLayout({
        heading: 'Request received',
        preheader: `${m.type.name}, ${clientWhen(m)}`,
        body: `<p>Dear ${esc(firstName(m))},</p>
<p>Thank you for your request. The time is being kept for you, and we'll email you as soon as it is confirmed.</p>
${summary(m, clientWhen(m))}
${button(m.clientUrl, 'View your request')}
<p style="${small}">Use the button to change the time or cancel.</p>`,
      }),
    }),
    toOwner(m, {
      subject: `Booking request: ${m.type.name}, ${ownerWhen(m)}`,
      html: emailLayout({
        heading: 'New booking request',
        preheader: `${m.booking.name} would like ${ownerWhen(m)}`,
        body: `${who(m)}
${summary(m, ownerWhen(m))}
<p>The time is kept for them until you answer.</p>
${button(m.ownerUrl, 'Confirm or decline')}
<p style="${small}">Their notes, if they left any, are on that page. Reply to this email to write to them.</p>`,
      }),
    }),
  ]);
}

/** A booking is confirmed: paid for, or a request the owner said yes to. */
export function sendConfirmed(m: BookingMail) {
  if (m.env.debug) console.log(`[booking:debug] client link for ${m.booking.id}: ${m.clientUrl}`);
  const paid = m.booking.amountCents ? ` Payment of ${usd(m.booking.amountCents)} was received.` : '';
  return all(m, [
    toClient(m, {
      subject: `Your consultation is confirmed — ${clientWhen(m)}`,
      attachments: [invite(m, false)],
      html: emailLayout({
        heading: 'Your consultation is confirmed',
        preheader: `${m.type.name}, ${clientWhen(m)}`,
        body: `<p>Dear ${esc(firstName(m))},</p>
<p>Your consultation is booked.${esc(paid)} The attached invitation adds it to your calendar.</p>
${summary(m, clientWhen(m))}
${howToJoin(m)}
${button(m.clientUrl, 'Change or cancel')}
<p style="${small}">Consultations are educational and are not a substitute for medical advice, diagnosis or treatment.</p>
<p>With care,<br>The Divine Vine</p>`,
      }),
    }),
    toOwner(m, {
      subject: `Booked: ${m.type.name}, ${ownerWhen(m)}${m.booking.amountCents ? ` — ${usd(m.booking.amountCents)}` : ''}`,
      attachments: [invite(m, true)],
      html: emailLayout({
        heading: 'Consultation booked',
        preheader: `${m.booking.name}, ${ownerWhen(m)}`,
        body: `${who(m)}
${summary(m, ownerWhen(m))}
<p>Open the attached invitation to add it to your calendar.</p>
${button(m.ownerUrl, 'Open the booking')}
<p style="${small}">Reply to this email to write to them.</p>`,
      }),
    }),
  ]);
}

export function sendDeclined(m: BookingMail) {
  return toClient(m, {
    subject: `About your request — ${m.type.name}`,
    html: emailLayout({
      heading: 'We could not confirm that time',
      body: `<p>Dear ${esc(firstName(m))},</p>
<p>We're sorry: we aren't able to meet at the time you asked for (${esc(clientWhen(m))}).</p>
<p>You're welcome to choose another time, or reply to this email and we'll find one together.</p>
${button(`${m.env.siteUrl}/booking`, 'Choose another time')}`,
    }),
  });
}

export function sendCancelled(m: BookingMail, by: 'client' | 'owner') {
  const refund = m.booking.amountCents
    ? `<p><strong>This session was paid for (${usd(m.booking.amountCents)}).</strong> Refunds are not automatic: if one is due, send it from Stripe.</p>${
        m.booking.paymentIntentId
          ? `<p><a href="${esc(stripePayment(m))}" style="color:#8a4a7d">Open the payment in Stripe</a></p>`
          : ''
      }`
    : '';
  return all(m, [
    toClient(m, {
      subject: `Your consultation is cancelled — ${clientWhen(m)}`,
      attachments: [invite(m, false, true)],
      html: emailLayout({
        heading: 'Consultation cancelled',
        body: `<p>Dear ${esc(firstName(m))},</p>
<p>${by === 'client' ? 'As you asked, your' : 'We are sorry to say that your'} consultation on ${esc(clientWhen(m))} has been cancelled.</p>
${m.booking.amountCents ? '<p>If you paid for this session, reply to this email and we will sort out your refund.</p>' : ''}
${button(`${m.env.siteUrl}/booking`, 'Book another time')}`,
      }),
    }),
    toOwner(m, {
      subject: `Cancelled: ${m.type.name}, ${ownerWhen(m)}`,
      attachments: [invite(m, true, true)],
      html: emailLayout({
        heading: 'Consultation cancelled',
        body: `<p>${by === 'client' ? 'The client cancelled this session.' : 'You cancelled this session.'} The time is open for booking again.</p>
${who(m)}
${summary(m, ownerWhen(m))}
${refund}`,
      }),
    }),
  ]);
}

export function sendMoved(m: BookingMail, previousStart: number) {
  const confirmed = m.booking.status === 'confirmed';
  return all(m, [
    toClient(m, {
      subject: `Your consultation has moved — ${clientWhen(m)}`,
      attachments: confirmed ? [invite(m, false)] : undefined,
      html: emailLayout({
        heading: 'New time',
        body: `<p>Dear ${esc(firstName(m))},</p>
<p>Your consultation has moved from ${esc(clientWhen(m, previousStart))} to:</p>
${summary(m, clientWhen(m))}
${confirmed ? howToJoin(m) : '<p>We will email you as soon as the new time is confirmed.</p>'}
${button(m.clientUrl, 'Change or cancel')}`,
      }),
    }),
    toOwner(m, {
      subject: `Moved: ${m.type.name}, now ${ownerWhen(m)}`,
      attachments: confirmed ? [invite(m, true)] : undefined,
      html: emailLayout({
        heading: 'A consultation has moved',
        body: `<p>The client moved this session from ${esc(ownerWhen(m, previousStart))} to:</p>
${summary(m, ownerWhen(m))}
${who(m)}
${button(m.ownerUrl, confirmed ? 'Open the booking' : 'Confirm or decline')}`,
      }),
    }),
  ]);
}

export function sendReminder(m: BookingMail) {
  return toClient(m, {
    subject: `Reminder: your consultation is ${clientWhen(m)}`,
    html: emailLayout({
      heading: 'See you soon',
      preheader: `${m.type.name}, ${clientWhen(m)}`,
      body: `<p>Dear ${esc(firstName(m))},</p>
<p>A reminder of your consultation:</p>
${summary(m, clientWhen(m))}
${howToJoin(m)}
${button(m.clientUrl, 'View your booking')}`,
    }),
  });
}

const stripePayment = (m: BookingMail) =>
  `https://dashboard.stripe.com/${/^(rk|sk)_test_/.test(m.env.stripeSecretKey ?? '') ? 'test/' : ''}payments/${encodeURIComponent(m.booking.paymentIntentId ?? '')}`;

/** Rare: a payment arrived after its hold ran out and the time had gone to someone else. */
export function sendSlotLost(m: BookingMail) {
  return all(m, [
    toOwner(m, {
      subject: `Action needed: paid booking #${ref(m)} has no time slot`,
      html: emailLayout({
        heading: 'A payment needs your attention',
        body: `<p>A client paid${m.booking.amountCents ? ` ${usd(m.booking.amountCents)}` : ''} for a session, but took so long at checkout that the time was given to someone else. They do <strong>not</strong> have a booking.</p>
${who(m)}
${summary(m, ownerWhen(m))}
<p>Please reply to this email to arrange another time with them, or refund the payment in Stripe.</p>
${m.booking.paymentIntentId ? `<p><a href="${esc(stripePayment(m))}" style="color:#8a4a7d">Open the payment in Stripe</a></p>` : ''}`,
      }),
    }),
    toClient(m, {
      subject: 'About your consultation booking',
      html: emailLayout({
        heading: 'We need to find you a new time',
        body: `<p>Dear ${esc(firstName(m))},</p>
<p>Your payment arrived, but the time you chose (${esc(clientWhen(m))}) was no longer free when it did. We're sorry about that.</p>
<p>We'll be in touch shortly to arrange another time or to refund you in full. You can also simply reply to this email.</p>`,
      }),
    }),
  ]);
}
