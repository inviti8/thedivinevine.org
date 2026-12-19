<script lang="ts">
  // A month grid and a list of times. Loads every open time for one consultation
  // type and lets the visitor pick one, shown in the time zone they choose.
  import { dayKey, dayLabel, detectZone, monthCells, monthLabel, timeLabel, zoneList } from '~/lib/booking-ui';

  let {
    type,
    token = '',
    reload = 0,
    value = $bindable(null),
    tz = $bindable(''),
  }: { type: string; token?: string; reload?: number; value?: string | null; tz?: string } = $props();

  const UNAVAILABLE = 'We could not load the calendar. Please try again shortly, or email us to arrange a session.';

  let slots = $state<string[]>([]);
  let ownerTz = $state('America/Los_Angeles');
  let loading = $state(true);
  let error = $state('');
  let wantedMonth = $state('');
  let day = $state<string | null>(null);

  async function load(forType: string, withToken: string) {
    loading = true;
    error = '';
    try {
      const query = new URLSearchParams({ type: forType, ...(withToken && { t: withToken }) });
      const res = await fetch(`/api/booking/availability?${query}`);
      if (!res.ok) throw new Error();
      const data = await res.json();
      slots = data.slots;
      ownerTz = data.timezone;
    } catch {
      slots = [];
      error = UNAVAILABLE;
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    reload; // a new number asks for a fresh list
    load(type, token);
  });
  $effect(() => {
    if (!tz) tz = detectZone(ownerTz);
  });

  const zone = $derived(tz || ownerTz);
  const byDay = $derived.by(() => {
    const map = new Map<string, string[]>();
    for (const s of slots) {
      const key = dayKey(zone, s);
      map.set(key, [...(map.get(key) ?? []), s]);
    }
    return map;
  });
  const months = $derived([...new Set([...byDay.keys()].map((k) => k.slice(0, 7)))].sort());
  // Always a month that has open times, so the grid never has to draw an empty one.
  const month = $derived(months.includes(wantedMonth) ? wantedMonth : (months[0] ?? ''));
  const zones = $derived(zoneList(zone, ownerTz));

  // Keep the day and the chosen time pointing at things that still exist.
  $effect(() => {
    if (value && !slots.includes(value) && !loading) value = null;
    if (value) {
      day = dayKey(zone, value);
      wantedMonth = day.slice(0, 7);
    } else if (day && !byDay.has(day)) day = null;
  });

  const at = $derived(months.indexOf(month));
  const pickDay = (key: string) => {
    if (day !== key) value = null;
    day = key;
  };
</script>

{#if loading}
  <p class="text-parchment-dim italic" role="status">Loading the calendar…</p>
{:else if error}
  <p role="alert">{error}</p>
{:else if !slots.length || !month}
  <p>There are no open times at the moment. Please check back soon, or email us to arrange a session.</p>
{:else}
  <div class="grid gap-8 md:grid-cols-2">
    <div>
      <div class="flex items-center justify-between">
        <button type="button" class="cal-nav" disabled={at <= 0} onclick={() => (wantedMonth = months[at - 1])} aria-label="Previous month">‹</button>
        <p class="eyebrow" aria-live="polite">{monthLabel(month)}</p>
        <button type="button" class="cal-nav" disabled={at >= months.length - 1} onclick={() => (wantedMonth = months[at + 1])} aria-label="Next month">›</button>
      </div>
      <div class="mt-3 grid grid-cols-7 gap-1 text-center text-xs text-parchment-dim" aria-hidden="true">
        {#each ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as d}<span>{d}</span>{/each}
      </div>
      <div class="mt-1 grid grid-cols-7 gap-1">
        {#each monthCells(month) as cell}
          {#if cell === null}
            <span></span>
          {:else}
            <button
              type="button"
              class="cal-day"
              class:is-chosen={cell === day}
              disabled={!byDay.has(cell)}
              aria-pressed={cell === day}
              aria-label={dayLabel(cell) + (byDay.has(cell) ? '' : ', no open times')}
              onclick={() => pickDay(cell)}
            >{Number(cell.slice(8))}</button>
          {/if}
        {/each}
      </div>
    </div>

    <div>
      {#if day}
        <p class="eyebrow">{dayLabel(day)}</p>
        <div class="mt-3 grid grid-cols-3 gap-2">
          {#each byDay.get(day) ?? [] as slot}
            <button type="button" class="cal-time" class:is-chosen={slot === value} aria-pressed={slot === value} onclick={() => (value = slot)}>
              {timeLabel(zone, slot)}
            </button>
          {/each}
        </div>
      {:else}
        <p class="text-parchment-dim italic">Choose a day to see its open times.</p>
      {/if}
      <label class="mt-6 block text-xs text-parchment-dim">
        Times are shown in
        <select class="cal-zone" bind:value={tz}>
          {#each zones as z}<option value={z}>{z.replaceAll('_', ' ')}</option>{/each}
        </select>
      </label>
    </div>
  </div>
{/if}
