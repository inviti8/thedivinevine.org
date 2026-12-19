-- Booking (DESIGN.md §7): what was paid, so a cancellation can point the owner at
-- the payment to refund, and a counter that rises each time a booking's calendar
-- invite is sent again (calendar apps use it to tell an update from a duplicate).
ALTER TABLE bookings ADD COLUMN stripe_payment_intent TEXT;
ALTER TABLE bookings ADD COLUMN amount_cents INTEGER;
ALTER TABLE bookings ADD COLUMN sequence INTEGER NOT NULL DEFAULT 0;
