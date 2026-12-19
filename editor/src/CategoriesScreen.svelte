<script lang="ts">
  import { messageOf, type Change } from './lib/api';
  import { categoryToFile, emptyCategory, validateCategory, type CategoryEntry, type CategoryForm } from './lib/categories';
  import type { Problems } from './lib/form';
  import type { ProductEntry } from './lib/products';
  import Actions from './Actions.svelte';
  import BodyField from './BodyField.svelte';
  import Field from './Field.svelte';

  interface Props {
    categories: CategoryEntry[];
    products: ProductEntry[];
    busy: boolean;
    onsave: (changes: Change[], message: string) => Promise<void>;
    ondirty: (dirty: boolean) => void;
  }
  let { categories, products, busy, onsave, ondirty }: Props = $props();

  let start = $state<CategoryForm | null>(null);
  let form = $state<CategoryForm | null>(null);
  let locked = $state<CategoryEntry | null>(null);
  let problems = $state<Problems>({});
  let tried = $state(false);
  let saving = $state('');
  let failure = $state('');
  let confirmRemove = $state(false);

  const dirty = $derived(!!form && JSON.stringify(form) !== JSON.stringify(start));
  const inUse = (slug: string) => products.filter((p) => p.form?.category === slug).length;
  const taken = $derived(categories.map((c) => c.slug));

  $effect(() => ondirty(dirty));
  $effect(() => {
    if (tried && form) {
      problems = validateCategory(form, taken);
      if (!Object.keys(problems).length) failure = '';
    }
  });

  function open(next: CategoryForm) {
    // Two separate copies: one to edit, one to compare against.
    start = $state.snapshot(next) as CategoryForm;
    form = $state.snapshot(next) as CategoryForm;
    problems = {};
    tried = false;
    failure = '';
    confirmRemove = false;
  }

  function close() {
    form = start = locked = null;
  }

  async function run(label: string, changes: Change[], message: string) {
    saving = label;
    failure = '';
    try {
      await onsave(changes, message);
    } catch (e) {
      failure = messageOf(e);
    } finally {
      saving = '';
    }
  }

  function save() {
    if (!form) return;
    tried = true;
    problems = validateCategory(form, taken);
    if (Object.keys(problems).length) {
      failure = 'Some things need fixing before this can be published. They are marked in red above.';
      return;
    }
    const file = categoryToFile($state.snapshot(form) as CategoryForm);
    run('Publishing…', [{ path: file.path, text: file.text }], `${form.isNew ? 'Add' : 'Update'} category ${form.name.trim()}`);
  }
</script>

{#if form && start}
  <button type="button" class="quiet" disabled={!!saving || dirty} title={dirty ? "Publish or cancel your changes first" : ""} onclick={close}>← All categories</button>
  <h1>{form.isNew ? 'New category' : start.name}</h1>
  <form onsubmit={(e) => { e.preventDefault(); save(); }} novalidate>
    <Field label="Name" id="cat-name" error={problems.name}>
      <input id="cat-name" type="text" bind:value={form.name} />
    </Field>
    <Field label="Short description" id="cat-description" hint="One line, shown under the name." error={problems.description}>
      <input id="cat-description" type="text" bind:value={form.description} />
    </Field>
    <Field label="Position" id="cat-order" hint="Where it comes in menus: 1 is first." error={problems.order}>
      <input id="cat-order" type="text" inputmode="numeric" bind:value={form.order} style="max-width: 8rem" />
    </Field>
    <BodyField label="Longer text" id="cat-body" bind:value={form.body} rows={5}
      hint="Optional. Shown at the top of the category’s page. Leave an empty line between paragraphs." />

    {#if !form.isNew}
      <h2>Remove</h2>
      {#if inUse(start.slug)}
        <p class="hint">This category has {inUse(start.slug)} product{inUse(start.slug) === 1 ? '' : 's'}. Move or remove them first; then it can be removed.</p>
      {:else if confirmRemove}
        <div class="notice error">
          <p>Remove the category <strong>{start.name}</strong>?</p>
          <button type="button" class="danger" disabled={!!saving}
            onclick={() => run('Removing…', [{ path: categoryToFile(start!).path, delete: true }], `Remove category ${start!.name}`)}>Yes, remove it</button>
          <button type="button" onclick={() => (confirmRemove = false)}>No, keep it</button>
        </div>
      {:else}
        <button type="button" class="danger" disabled={!!saving} onclick={() => (confirmRemove = true)}>Remove this category…</button>
      {/if}
    {/if}

    {#if failure}<div class="notice error" role="alert">{failure}</div>{/if}
    <Actions {dirty} {saving} label={form.isNew ? 'Publish category' : 'Publish changes'} onleave={close} />
  </form>
{:else if locked}
  <button type="button" class="quiet" onclick={close}>← All categories</button>
  <h1>{locked.name}</h1>
  <div class="notice warn">
    <p><strong>This category can’t be edited in the app.</strong></p>
    <p>{locked.readOnly}</p>
    <p>Ask the developer to change it. Nothing about it has been altered.</p>
  </div>
{:else}
  <div class="list-head">
    <h1>Categories</h1>
    <button type="button" class="primary" disabled={busy}
      onclick={() => open(emptyCategory(Math.max(0, ...categories.map((c) => (c.order < 99 ? c.order : 0))) + 1))}>+ Add a category</button>
  </div>
  <ul class="products">
    {#each categories as c (c.path)}
      <li>
        <button type="button" class="product" disabled={busy} onclick={() => (c.form ? open(c.form) : (locked = c))}>
          <span class="name">{c.name}</span>
          {#if c.form}
            <span class="meta">{inUse(c.slug)} product{inUse(c.slug) === 1 ? '' : 's'}</span>
          {:else}
            <span class="badge locked">Can’t be edited here</span>
          {/if}
        </button>
      </li>
    {:else}
      <li class="center">There are no categories yet.</li>
    {/each}
  </ul>
{/if}
