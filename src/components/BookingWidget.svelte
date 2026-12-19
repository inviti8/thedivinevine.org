<script lang="ts">
  // The booking page: choose a kind of session, choose a time, leave your details.
  // Paid sessions go on to Stripe Checkout; free ones are sent to the owner to confirm.
  import { tick } from 'svelte';
  import { whenLabel } from '~/lib/booking-ui';
  import SlotPicker from './SlotPicker.svelte';

  interface TypeCard {
    slug: string;
    name: string;
    mode: 'paid' | 'request';
    durationMin: number;
    price: string;
    description: string;
  }

  let { types, contactEmail }: { types: TypeCard[]; contactEmail: string } = $props();

  const UNAVAILABLE = 'Online booking is temporarily unavailable. Please email us to arrange a session.';

  let chosen = $state<TypeCard | null>(null);
  let slot = $state<string | null>(null);
  let tz = $state('');
  let reload = $state(0);
  let name = $state('');
  let email = $state('');
  let phone = $state('');
  let notes = $state('');
  let website = $state(''); // honeypot: hidden from people, filled by bots
  let sending = $state(false);
  let error = $state('');
  let picker = $state<HTMLElement>();

  async function choose(type: TypeCard) {
    chosen = type;
    slot = null;
    error = '';
    await tick();
    picker?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!chosen || !slot) return;
    sending = true;
    error = '';
    try {
      const res = await fetch('/api/booking/hold', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: chosen.slug, start: slot, name, email, phone, notes, tz, website }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) {
        // The time went while they were typing: show what is open now.
        slot = null;
        reload++;
      }
      if (!res.ok) throw new Error(data.error || UNAVAILABLE);
      location.href = data.url ?? '/booking/requested';
    } catch (err) {
      error = err instanceof Error && err.message !== 'Failed to fetch' ? err.message : UNAVAILABLE;
      sending = false;
    }
  }
</script>

<section class="mx-auto grid max-w-4xl grid-cols-1 gap-8 px-4 pb-12 sm:px-6 md:grid-cols-2">
  {#each types as t}
    <article class="parchment flex flex-col">
      <p class="eyebrow">{t.durationMin} minutes</p>
      <h2 class="mt-2">{t.name}</h2>
      <p class="price mt-2">{t.price}</p>
      <p class="mt-4 flex-1">{t.description}</p>
      <p class="mt-4 text-sm italic">
        {t.mode === 'paid' ? 'Reserved and paid online.' : 'Requests are confirmed by email.'}
      </p>
      <button type="button" class="btn btn-primary mt-5 self-start" aria-pressed={chosen?.slug === t.slug} onclick={() => choose(t)}>
        {chosen?.slug === t.slug ? 'Selected' : 'Choose a time'}
      </button>
    </article>
  {/each}
</section>

{#if chosen}
  <section class="mx-auto max-w-4xl scroll-mt-24 px-4 pb-12 sm:px-6" bind:this={picker}>
    <hr class="rule" />
    <p class="eyebrow">{chosen.name}</p>
    <h2 class="mt-2 mb-6">Choose a time</h2>
    {#key chosen.slug}
      <SlotPicker type={chosen.slug} {reload} bind:value={slot} bind:tz />
    {/key}
  </section>

  {#if slot}
    <section class="mx-auto max-w-2xl px-4 pb-16 sm:px-6">
      <hr class="rule" />
      <h2 class="mb-2">Your details</h2>
      <p class="text-parchment-dim"><strong class="text-parchment">{whenLabel(tz, slot)}</strong> · {chosen.durationMin} minutes</p>
      <form onsubmit={submit} class="mt-6 space-y-4">
        <div>
          <label for="booking-name" class="eyebrow">Name</label>
          <input id="booking-name" class="field mt-1" bind:value={name} required maxlength="100" autocomplete="name" />
        </div>
        <div>
          <label for="booking-email" class="eyebrow">Email</label>
          <input id="booking-email" type="email" class="field mt-1" bind:value={email} required maxlength="254" autocomplete="email" />
        </div>
        <div>
          <label for="booking-phone" class="eyebrow">Phone (optional)</label>
          <input id="booking-phone" type="tel" class="field mt-1" bind:value={phone} maxlength="40" autocomplete="tel" />
        </div>
        <div>
          <label for="booking-notes" class="eyebrow">Anything you'd like us to know beforehand (optional)</label>
          <textarea id="booking-notes" class="field mt-1" rows="4" bind:value={notes} maxlength="2000"></textarea>
          <p class="mt-1 text-xs text-parchment-dim">A sentence or two is plenty. Please keep detailed health information for the session itself.</p>
        </div>
        <div class="hidden" aria-hidden="true">
          <label for="booking-website">Leave this field empty</label>
          <input id="booking-website" bind:value={website} tabindex="-1" autocomplete="off" />
        </div>
        {#if error}
          <p class="text-sm font-bold text-mauve" role="alert">{error}</p>
        {/if}
        <button class="btn btn-primary" disabled={sending}>
          {sending ? 'One moment…' : chosen.mode === 'paid' ? `Continue to payment · ${chosen.price}` : 'Request this time'}
        </button>
        {#if chosen.mode === 'paid'}
          <p class="text-xs text-parchment-dim">Your time is kept for 30 minutes while you pay. Payment is taken securely by Stripe.</p>
        {/if}
      </form>
    </section>
  {:else if error}
    <p class="mx-auto max-w-2xl px-4 pb-12 text-sm font-bold text-mauve sm:px-6" role="alert">{error}</p>
  {/if}
{/if}

<section class="mx-auto max-w-2xl px-4 pb-24 text-center sm:px-6">
  <hr class="rule" />
  <p class="text-parchment-dim">
    Prefer to arrange a time by email? Write to <a href={`mailto:${contactEmail}`}>{contactEmail}</a>.
  </p>
  <p class="mt-6 text-xs text-parchment-dim italic">
    Consultations are educational and are not a substitute for medical advice, diagnosis or treatment.
  </p>
</section>
