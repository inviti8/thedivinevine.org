// Owner-editable config (src/data/*.json), validated at import so a bad edit
// fails the build instead of breaking checkout or booking at runtime.
// The rules live in src/schema/config.ts, shared with the owner editor app.
import { z } from 'astro/zod';
import bookingRaw from '~/data/booking.json';
import shopRaw from '~/data/shop.json';
import { bookingSchema as bookingRules, shopSchema as shopRules } from '~/schema/config';

const bookingSchema = bookingRules(z);
const shopSchema = shopRules(z);

export type BookingConfig = z.infer<typeof bookingSchema>;
export type ConsultationType = BookingConfig['types'][number];
export type ShopConfig = z.infer<typeof shopSchema>;

export const booking: BookingConfig = bookingSchema.parse(bookingRaw);
export const shop: ShopConfig = shopSchema.parse(shopRaw);

export const formatUsd = (n: number) =>
  n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
