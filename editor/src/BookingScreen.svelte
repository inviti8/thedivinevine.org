<script lang="ts">
  import { messageOf, type Change } from './lib/api';
  import type { Problems } from './lib/form';
  import {
    DAY_NAMES, WEEKDAYS, bookingToFile, emptyType, readBooking, validateBooking, type BookingForm,
  } from './lib/settings';
  import Actions from './Actions.svelte';
  import Field from './Field.svelte';

  interface Props {
    source: string | null;
    onsave: (changes: Change[], message: string) => Promise<void>;
    ondirty: (dirty: boolean) => void;
  }
  let { source, onsave, ondirty }: Props = $props();

  let unreadable = $state('');
  let start = $state<BookingForm | null>(null);
  let form = $state<BookingForm | null>(null);
  let problems = $state<Problems>({});
  let tried = $state(false);
  let saving = $state('');
  let failure = $state('');

  function reset() {
    try {
      if (source === null) throw new Error('The booking settings file is missing.');
      // Two separate copies: one to edit, one to compare against.
      start = readBooking(source);
      form = readBooking(source);
      unreadable = '';
    } catch (e) {
      unreadable = messageOf(e);
      start = form = null;
    }
    problems = {};
    tried = false;
    failure = '';
  }
  reset();

  const dirty = $derived(!!form && JSON.stringify(form) !== JSON.stringify(start));
  $effect(() => ondirty(dirty));
  $effect(() => {
    if (tried && form) {
      problems = validateBooking(form);
      if (!Object.keys(problems).length) failure = '';
    }
  });

  async function save() {
    if (!form) return;
    tried = true;
    problems = validateBooking(form);
    if (Object.keys(problems).length) {
      failure = 'Some things need fixing before this can be published. They are marked in red above.';
      return;
    }
    const file = bookingToFile($state.snapshot(form) as BookingForm);
    saving = 'Publishing…';
    failure = '';
    try {
      await onsave([{ path: file.path, text: file.text }], 'Update booking settings');
    } catch (e) {
      failure = messageOf(e);
    } finally {
      saving = '';
    }
  }
</script>

<h1>Booking</h1>
{#if !form}
  <div class="notice warn">
    <p><strong>The booking settings can’t be edited in the app.</strong></p>
    <p>{unreadable}</p>
    <p>Ask the developer to look at it. Nothing has been altered.</p>
  </div>
{:else}
  <form onsubmit={(e) => { e.preventDefault(); save(); }} novalidate>
    <h2>Consultations you offer</h2>
    {#if problems.types}<p class="error" role="alert">{problems.types}</p>{/if}
    {#each form.types as type, i}
      <div class="card">
        <Field label="Name" id={`type-name-${i}`} error={problems[`types.${i}.name`]}>
          <input id={`type-name-${i}`} type="text" bind:value={type.name} />
        </Field>
        <Field label="How it is booked" id={`type-mode-${i}`}>
          <select id={`type-mode-${i}`} bind:value={type.mode}>
            <option value="paid">Booked and paid for on the site</option>
            <option value="request">Requested on the site, then confirmed by you by email (no payment)</option>
          </select>
        </Field>
        <div class="row">
          <Field label="Length" id={`type-length-${i}`} error={problems[`types.${i}.durationMin`]}>
            <div class="with-unit"><input id={`type-length-${i}`} type="text" inputmode="numeric" bind:value={type.durationMin} /><span>minutes</span></div>
          </Field>
          <Field label="Price" id={`type-price-${i}`} hint={type.mode === 'request' ? 'Leave empty or 0 if it is free.' : ''} error={problems[`types.${i}.priceUsd`]}>
            <div class="with-unit"><span>$</span><input id={`type-price-${i}`} type="text" inputmode="decimal" bind:value={type.priceUsd} /></div>
          </Field>
        </div>
        <Field label="Description" id={`type-about-${i}`} error={problems[`types.${i}.description`]}>
          <textarea id={`type-about-${i}`} rows="3" bind:value={type.description}></textarea>
        </Field>
        <p><button type="button" class="danger small" onclick={() => (form!.types = form!.types.filter((_, j) => j !== i))}>Remove this consultation</button></p>
      </div>
    {/each}
    <button type="button" onclick={() => (form!.types = [...form!.types, emptyType()])}>+ Add a consultation</button>

    <h2>Your weekly hours</h2>
    <p class="hint">When people can book. Times are Pacific time (Los Angeles). Days you are away go in your “Unavailable” calendar, not here.</p>
    {#each WEEKDAYS as day}
      <div class="day">
        <span class="day-name">{DAY_NAMES[day]}</span>
        <div class="day-hours">
          {#each form.hours[day] as range, i}
            <div class="range" class:invalid={!!problems[`hours.${day}.${i}`]}>
              <input type="time" bind:value={range.from} aria-label={`${DAY_NAMES[day]} from`} />
              <span>to</span>
              <input type="time" bind:value={range.to} aria-label={`${DAY_NAMES[day]} to`} />
              <button type="button" class="small" onclick={() => (form!.hours[day] = form!.hours[day].filter((_, j) => j !== i))}>Remove</button>
            </div>
            {#if problems[`hours.${day}.${i}`]}<p class="error" role="alert">{problems[`hours.${day}.${i}`]}</p>{/if}
          {:else}
            <span class="hint">Closed</span>
          {/each}
          <button type="button" class="quiet" onclick={() => (form!.hours[day] = [...form!.hours[day], { from: '10:00', to: '16:00' }])}>+ Add hours</button>
        </div>
      </div>
    {/each}

    <h2>How you meet</h2>
    <Field label="Usually by" id="meet-format">
      <select id="meet-format" bind:value={form.meeting.format} style="max-width: 16rem">
        <option value="video">Video call</option>
        <option value="phone">Phone call</option>
        <option value="in-person">In person</option>
      </select>
    </Field>
    <Field label="Meeting link" id="meet-url" hint="Your FaceTime (or other) link, sent to people when their booking is confirmed. Leave empty if there is none." error={problems['meeting.url']}>
      <input id="meet-url" type="text" bind:value={form.meeting.url} placeholder="https://" />
    </Field>
    <Field label="Note about meeting" id="meet-note" hint="Shown on the booking page and in the confirmation email.">
      <textarea id="meet-note" rows="2" bind:value={form.meeting.note}></textarea>
    </Field>

    <h2>Timing</h2>
    <div class="row">
      <Field label="Appointments can start every" id="book-slot" error={problems.slotIntervalMin}>
        <div class="with-unit"><input id="book-slot" type="text" inputmode="numeric" bind:value={form.slotIntervalMin} /><span>minutes</span></div>
      </Field>
      <Field label="Gap kept between appointments" id="book-buffer" error={problems.bufferMin}>
        <div class="with-unit"><input id="book-buffer" type="text" inputmode="numeric" bind:value={form.bufferMin} /><span>minutes</span></div>
      </Field>
    </div>
    <div class="row">
      <Field label="Earliest someone can book" id="book-notice" error={problems.minNoticeHours}>
        <div class="with-unit"><input id="book-notice" type="text" inputmode="decimal" bind:value={form.minNoticeHours} /><span>hours ahead</span></div>
      </Field>
      <Field label="Furthest ahead someone can book" id="book-horizon" error={problems.horizonDays}>
        <div class="with-unit"><input id="book-horizon" type="text" inputmode="numeric" bind:value={form.horizonDays} /><span>days</span></div>
      </Field>
    </div>

    {#if failure}<div class="notice error" role="alert">{failure}</div>{/if}
    <Actions {dirty} {saving} label="Publish changes" onleave={reset} leaveLabel="No changes" question="Put everything back as it was?" />
  </form>
{/if}
