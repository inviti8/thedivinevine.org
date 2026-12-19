// The database's own guard against two bookings sharing a time. These go straight
// to the write, without the availability check in front, because that check can
// be passed by two requests at once.
import { describe, expect, it } from 'vitest';
import { createTestDb } from '~/test/db';
import { confirmPaid, getBooking, insertBooking, moveBooking, releaseHold, type NewBooking } from './bookings';

const at = (hhmm: string) => Date.parse(`2027-01-06T${hhmm}:00.000Z`);
const GAP = 15 * 60_000;
const NOW = Date.parse('2027-01-04T17:00:00Z');

const booking = (id: string, start: string, end: string, status: NewBooking['status'] = 'pending'): NewBooking => ({
  id, typeSlug: 't', start: at(start), end: at(end), status, name: 'A', email: `${id}@example.com`,
  holdExpiresAt: status === 'held' ? NOW + 1_800_000 : null,
});

describe('taking a time', () => {
  it('refuses a booking that overlaps an active one, whatever its start time', async () => {
    const db = createTestDb();
    expect(await insertBooking(db, booking('a', '18:00', '19:00'), GAP)).toBe(true);
    expect(await insertBooking(db, booking('same', '18:00', '18:20'), GAP)).toBe(false);
    expect(await insertBooking(db, booking('inside', '18:30', '18:50'), GAP)).toBe(false);
    expect(await insertBooking(db, booking('across', '17:30', '18:30'), GAP)).toBe(false);
    expect(await insertBooking(db, booking('around', '17:00', '20:00'), GAP)).toBe(false);
  });

  it('keeps the gap clear on both sides, and allows what lies beyond it', async () => {
    const db = createTestDb();
    await insertBooking(db, booking('a', '18:00', '19:00'), GAP);
    expect(await insertBooking(db, booking('touching', '19:00', '19:20'), GAP)).toBe(false);
    expect(await insertBooking(db, booking('before', '17:30', '17:50'), GAP)).toBe(false); // ends 10 minutes before
    expect(await insertBooking(db, booking('after', '19:15', '19:35'), GAP)).toBe(true);
    expect(await insertBooking(db, booking('earlier', '17:25', '17:45'), GAP)).toBe(true);
    expect(await insertBooking(db, booking('nogap', '19:35', '19:50'), 0)).toBe(true);
  });

  it('only counts bookings that are still active', async () => {
    const db = createTestDb();
    await insertBooking(db, booking('a', '18:00', '19:00', 'held'), GAP);
    await releaseHold(db, 'a', NOW);
    expect(await insertBooking(db, booking('b', '18:30', '18:50'), GAP)).toBe(true);
  });
});

describe('moving a booking', () => {
  it('refuses a time that overlaps another booking, but not its own', async () => {
    const db = createTestDb();
    await insertBooking(db, booking('a', '18:00', '19:00'), GAP);
    await insertBooking(db, booking('b', '20:00', '20:20'), GAP);
    expect(await moveBooking(db, 'b', at('18:30'), at('18:50'), NOW, GAP)).toBe(false);
    expect((await getBooking(db, 'b'))!.start).toBe(at('20:00'));
    expect(await moveBooking(db, 'b', at('20:10'), at('20:30'), NOW, GAP)).toBe(true); // overlaps only itself
    expect(await getBooking(db, 'b')).toMatchObject({ start: at('20:10'), sequence: 1 });
  });
});

describe('a payment for a hold that ran out', () => {
  const pay = { stripeSessionId: 'cs_test_1', paymentIntentId: 'pi_1', amountCents: 7500 };

  it('gets its time back only when nothing overlapping has been booked since', async () => {
    const db = createTestDb();
    await insertBooking(db, booking('late', '18:00', '19:00', 'held'), GAP);
    await releaseHold(db, 'late', NOW);
    // Someone else takes a time that overlaps it but starts later.
    await insertBooking(db, booking('other', '18:30', '18:50'), GAP);
    expect(await confirmPaid(db, 'late', pay, NOW, GAP)).toBe('slot-lost');
    expect(await getBooking(db, 'late')).toMatchObject({ status: 'expired', amountCents: 7500 });
    expect(await confirmPaid(db, 'late', pay, NOW, GAP)).toBe('already'); // told once

    await insertBooking(db, booking('free', '21:00', '22:00', 'held'), GAP);
    await releaseHold(db, 'free', NOW);
    expect(await confirmPaid(db, 'free', { ...pay, stripeSessionId: 'cs_test_2' }, NOW, GAP)).toBe('confirmed');
    expect(await confirmPaid(db, 'free', { ...pay, stripeSessionId: 'cs_test_2' }, NOW, GAP)).toBe('already');
  });

  it('does not question a hold that is still live, even if the gap setting has grown since', async () => {
    const db = createTestDb();
    // Two back-to-back bookings taken while no gap was required.
    await insertBooking(db, booking('neighbour', '17:00', '18:00'), 0);
    await insertBooking(db, booking('paying', '18:00', '19:00', 'held'), 0);
    // The owner raises the gap while this client is on the Checkout page.
    expect(await confirmPaid(db, 'paying', pay, NOW, 30 * 60_000)).toBe('confirmed');
  });
});
