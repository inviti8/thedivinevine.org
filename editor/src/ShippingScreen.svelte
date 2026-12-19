<script lang="ts">
  import { messageOf, type Change } from './lib/api';
  import type { Problems } from './lib/form';
  import { emptyOption, readShop, shopToFile, validateShop, type ShopForm } from './lib/settings';
  import Actions from './Actions.svelte';
  import Field from './Field.svelte';

  interface Props {
    /** The settings file's text, or null when the file is missing. */
    source: string | null;
    onsave: (changes: Change[], message: string) => Promise<void>;
    ondirty: (dirty: boolean) => void;
  }
  let { source, onsave, ondirty }: Props = $props();

  let unreadable = $state('');
  let start = $state<ShopForm | null>(null);
  let form = $state<ShopForm | null>(null);
  let problems = $state<Problems>({});
  let tried = $state(false);
  let saving = $state('');
  let failure = $state('');

  function reset() {
    try {
      if (source === null) throw new Error('The shipping settings file is missing.');
      // Two separate copies: one to edit, one to compare against.
      start = readShop(source);
      form = readShop(source);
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
      problems = validateShop(form);
      if (!Object.keys(problems).length) failure = '';
    }
  });

  async function save() {
    if (!form) return;
    tried = true;
    problems = validateShop(form);
    if (Object.keys(problems).length) {
      failure = 'Some things need fixing before this can be published. They are marked in red above.';
      return;
    }
    const file = shopToFile($state.snapshot(form) as ShopForm);
    saving = 'Publishing…';
    failure = '';
    try {
      await onsave([{ path: file.path, text: file.text }], 'Update shipping settings');
    } catch (e) {
      failure = messageOf(e);
    } finally {
      saving = '';
    }
  }
</script>

<h1>Shipping</h1>
{#if !form}
  <div class="notice warn">
    <p><strong>The shipping settings can’t be edited in the app.</strong></p>
    <p>{unreadable}</p>
    <p>Ask the developer to look at it. Nothing has been altered.</p>
  </div>
{:else}
  <form onsubmit={(e) => { e.preventDefault(); save(); }} novalidate>
    <h2>Ways to ship</h2>
    {#if problems.options}<p class="error" role="alert">{problems.options}</p>{/if}
    {#each form.options as option, i}
      <div class="card">
        <Field label="Name" id={`ship-name-${i}`} hint="What the shopper sees at checkout." error={problems[`options.${i}.name`]}>
          <input id={`ship-name-${i}`} type="text" bind:value={option.name} />
        </Field>
        <div class="row">
          <Field label="Price" id={`ship-price-${i}`} error={problems[`options.${i}.amountUsd`]}>
            <div class="with-unit"><span>$</span><input id={`ship-price-${i}`} type="text" inputmode="decimal" bind:value={option.amountUsd} /></div>
          </Field>
          <Field label="Arrives in, at the soonest" id={`ship-min-${i}`} error={problems[`options.${i}.minDays`]}>
            <div class="with-unit"><input id={`ship-min-${i}`} type="text" inputmode="numeric" bind:value={option.minDays} /><span>days</span></div>
          </Field>
          <Field label="At the latest" id={`ship-max-${i}`} error={problems[`options.${i}.maxDays`]}>
            <div class="with-unit"><input id={`ship-max-${i}`} type="text" inputmode="numeric" bind:value={option.maxDays} /><span>days</span></div>
          </Field>
        </div>
        <label class="switch">
          <input type="checkbox" bind:checked={option.freeOverThreshold} />
          <span><strong>Free on large orders</strong><span class="hint"><br />Free when the order reaches the amount below.</span></span>
        </label>
        <p><button type="button" class="danger small" onclick={() => (form!.options = form!.options.filter((_, j) => j !== i))}>Remove this way to ship</button></p>
      </div>
    {/each}
    <button type="button" onclick={() => (form!.options = [...form!.options, emptyOption()])}>+ Add a way to ship</button>

    <h2>Order rules</h2>
    <div class="row">
      <Field label="Free shipping from" id="ship-free" hint="Orders of this amount or more. Use 0 to switch free shipping off." error={problems.freeShippingThresholdUsd}>
        <div class="with-unit"><span>$</span><input id="ship-free" type="text" inputmode="decimal" bind:value={form.freeShippingThresholdUsd} /></div>
      </Field>
      <Field label="Most of one product per order" id="ship-max-qty" hint="The largest quantity of a single product someone can buy at once." error={problems.maxQuantityPerItem}>
        <input id="ship-max-qty" type="text" inputmode="numeric" bind:value={form.maxQuantityPerItem} />
      </Field>
    </div>

    {#if failure}<div class="notice error" role="alert">{failure}</div>{/if}
    <Actions {dirty} {saving} label="Publish changes" onleave={reset} leaveLabel="No changes" question="Put everything back as it was?" />
  </form>
{/if}
