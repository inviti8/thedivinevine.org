<script lang="ts">
  // The page behind the link in a booking email. The client can move or cancel
  // their session; the owner can answer a request or cancel a session.
  import { onMount } from 'svelte';
  import { detectZone, whenLabel } from '~/lib/booking-ui';
  import SlotPicker from './SlotPicker.svelte';

  interface View {
    role: 'client' | 'owner';
    status: 'held' | 'pending' | 'confirmed' | 'declined' | 'cancelled' | 'expired';
    type: { slug: string; name: string; durationMin: number };
    start: string;
    timezone: string;
    minNoticeHours: number;
    paid: boolean;
    name: string;
    email?: string;
    phone?: string | null;
    notes?: string | null;
    clientTz?: string | null;
    can: { confirm: boolean; decline: boolean; cancel: boolean; move: boolean };
  }

  let { contactEmail }: { contactEmail: string } = $props();

  const UNAVAILABLE = 'Something went wrong. Please try again shortly.';
  const STATUS: Record<View['status'], string> = {
    held: 'Waiting for payment',
    pending: 'Waiting to be confirmed',
    confirmed: 'Confirmed',
    declined: 'Declined',
    cancelled: 'Cancelled',
    expired: 'No longer active',
  };

  let token = '';
  let view = $state<View | null>(null);
  let loading = $state(true);
  let error = $state('');
  let notice = $state('');
  let busy = $state(false);
  let moving = $state(false);
  let confirmingCancel = $state(false);
  let slot = $state<string | null>(null);
  let tz = $state('');
  let reload = $state(0);

  // The owner sees her own time zone; the client sees theirs.
  const zone = $derived(view ? (view.role === 'owner' ? view.timezone : tz || detectZone(view.timezone)) : 'UTC');

  onMount(async () => {
    token = new URLSearchParams(location.search).get('t') ?? '';
    try {
      const res = await fetch(`/api/booking/manage?t=${encodeURIComponent(token)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || UNAVAILABLE);
      view = data;
    } catch (err) {
      error = err instanceof Error && err.message !== 'Failed to fetch' ? err.message : UNAVAILABLE;
    } finally {
      loading = false;
    }
  });

  async function act(action: 'confirm' | 'decline' | 'cancel' | 'move', done: string) {
    busy = true;
    error = '';
    notice = '';
    try {
      const res = await fetch('/api/booking/manage', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ t: token, action, ...(action === 'move' && { start: slot }) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (action === 'move') {
          slot = null;
          reload++;
        }
        throw new Error(data.error || UNAVAILABLE);
      }
      view = data;
      notice = done;
      moving = false;
      confirmingCancel = false;
      slot = null;
    } catch (err) {
      error = err instanceof Error && err.message !== 'Failed to fetch' ? err.message : UNAVAILABLE;
    } finally {
      busy = false;
    }
  }
</script>

{#if loading}
  <p class="text-parchment-dim italic" role="status">Loading…</p>
{:else if !view}
  <p role="alert">{error}</p>
  <p class="mt-4">Need a hand? Write to <a href={`mailto:${contactEmail}`}>{contactEmail}</a>.</p>
{:else}
  <div class="parchment text-left">
    <p class="eyebrow">{STATUS[view.status]}</p>
    <h2 class="mt-2">{view.type.name}</h2>
    <p class="mt-3 text-lg"><strong>{whenLabel(zone, view.start)}</strong></p>
    <p class="text-sm">{view.type.durationMin} minutes{view.paid ? ' · paid' : ''}</p>

    {#if view.role === 'owner'}
      <hr class="my-4 border-ink/20" />
      <p><strong>{view.name}</strong></p>
      <p><a href={`mailto:${view.email}`}>{view.email}</a>{view.phone ? ` · ${view.phone}` : ''}</p>
      {#if view.clientTz && view.clientTz !== view.timezone}
        <p class="text-sm">For them: {whenLabel(view.clientTz, view.start)}</p>
      {/if}
      {#if view.notes}
        <p class="eyebrow mt-4">Their note</p>
        <p class="mt-1 whitespace-pre-wrap">{view.notes}</p>
      {/if}
    {/if}
  </div>

  {#if notice}
    <p class="mt-6 font-bold" role="status">{notice}</p>
  {/if}
  {#if error}
    <p class="mt-6 font-bold text-mauve" role="alert">{error}</p>
  {/if}

  <div class="mt-6 flex flex-wrap justify-center gap-3">
    {#if view.can.confirm}
      <button class="btn btn-primary" disabled={busy} onclick={() => act('confirm', 'Confirmed. They have been emailed, and the invitation for your calendar is in your inbox.')}>Confirm</button>
    {/if}
    {#if view.can.decline}
      <button class="btn" disabled={busy} onclick={() => act('decline', 'Declined. They have been emailed and the time is open again.')}>Decline</button>
    {/if}
    {#if view.can.move && !moving}
      <button class="btn btn-primary" disabled={busy} onclick={() => ((moving = true), (confirmingCancel = false))}>Change the time</button>
    {/if}
    {#if view.can.cancel && !confirmingCancel}
      <button class="btn" disabled={busy} onclick={() => ((confirmingCancel = true), (moving = false))}>Cancel this session</button>
    {/if}
  </div>

  {#if confirmingCancel}
    <div class="mt-6">
      <p>Cancel this session? {view.paid && view.role === 'client' ? 'Reply to your confirmation email about a refund.' : ''}{view.paid && view.role === 'owner' ? 'Refunds are not automatic: send one from Stripe if it is due.' : ''}</p>
      <div class="mt-4 flex justify-center gap-3">
        <button class="btn btn-primary" disabled={busy} onclick={() => act('cancel', 'The session is cancelled. A confirmation has been emailed.')}>Yes, cancel it</button>
        <button class="btn" disabled={busy} onclick={() => (confirmingCancel = false)}>Keep it</button>
      </div>
    </div>
  {/if}

  {#if moving}
    <div class="mt-8 text-left">
      <hr class="rule" />
      <h2 class="mb-6">Choose a new time</h2>
      <SlotPicker type={view.type.slug} {token} {reload} bind:value={slot} bind:tz />
      <div class="mt-6 flex justify-center gap-3">
        <button class="btn btn-primary" disabled={busy || !slot} onclick={() => act('move', 'Your session has moved. A new confirmation has been emailed.')}>
          {slot ? `Move to ${whenLabel(zone, slot)}` : 'Choose a time above'}
        </button>
        <button class="btn" disabled={busy} onclick={() => ((moving = false), (slot = null))}>Keep the current time</button>
      </div>
    </div>
  {/if}

  {#if view.role === 'client' && !view.can.move && (view.status === 'confirmed' || view.status === 'pending')}
    <p class="mt-6 text-parchment-dim">
      Sessions can be changed online until {view.minNoticeHours} hours before they start. To change this one, write to
      <a href={`mailto:${contactEmail}`}>{contactEmail}</a>.
    </p>
  {/if}
  {#if view.role === 'client' && ['declined', 'cancelled', 'expired'].includes(view.status)}
    <p class="mt-6"><a class="btn" href="/booking">Book another time</a></p>
  {/if}
{/if}
