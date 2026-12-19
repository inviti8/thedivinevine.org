<script lang="ts">
  import { untrack } from 'svelte';
  import { api, messageOf, type Change } from './lib/api';
  import { asDataUrl, preparePhoto, type Photo } from './lib/photo';
  import { imageFile, slugify, toFile, validate, type Errors, type ProductEntry, type ProductForm } from './lib/products';
  import { claimWords } from './lib/wording';
  import ListField from './ListField.svelte';

  interface Props {
    initial: ProductForm;
    products: ProductEntry[];
    categories: { slug: string; name: string }[];
    /** Publishes; resolves when it is done, rejects with the reason when it failed. */
    onsave: (changes: Change[], message: string) => Promise<void>;
    onclose: () => void;
    ondirty?: (dirty: boolean) => void;
  }
  let { initial, products, categories, onsave, onclose, ondirty }: Props = $props();

  // The form works on its own copy; `start` is what it was opened with.
  const start = untrack(() => $state.snapshot(initial)) as ProductForm;
  let form = $state<ProductForm>(structuredClone(start));
  let errors = $state<Errors>({});
  let tried = $state(false);
  let saving = $state('');
  let problem = $state('');
  let photo = $state<Photo | null>(null);
  let photoProblem = $state('');
  let currentImage = $state('');
  let confirmDelete = $state(false);
  let confirmLeave = $state(false);
  let picker: HTMLInputElement;
  let descriptionBox: HTMLTextAreaElement;

  const takenSlugs = $derived(products.map((p) => p.slug));
  const dirty = $derived(photo !== null || JSON.stringify(form) !== JSON.stringify(start));
  const address = $derived(form.isNew ? slugify(form.name) : form.slug);
  const claims = $derived(claimWords(form.name, form.usage, form.description, form.tags.join(' ')));

  $effect(() => ondirty?.(dirty));

  // Once she has tried to save, problems update as she fixes them.
  $effect(() => {
    if (!tried) return;
    errors = validate(form, categories.map((c) => c.slug), takenSlugs);
    if (!Object.keys(errors).length) problem = '';
  });

  // Show the photo the product has now.
  $effect(() => {
    const url = start.primaryImage;
    if (!url) return;
    api.readImage(imageFile(url)).then((data) => (currentImage = asDataUrl(url, data)), () => (currentImage = ''));
  });

  async function pick(event: Event) {
    const file = (event.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    photoProblem = '';
    try {
      photo = await preparePhoto(file);
    } catch (e) {
      photoProblem = messageOf(e);
    }
    picker.value = '';
  }

  /** Puts ** or * around the selected words in the description. */
  function wrap(mark: string) {
    const { selectionStart: from, selectionEnd: to, value } = descriptionBox;
    const selected = value.slice(from, to) || 'text';
    form.description = value.slice(0, from) + mark + selected + mark + value.slice(to);
    queueMicrotask(() => {
      descriptionBox.focus();
      descriptionBox.setSelectionRange(from + mark.length, from + mark.length + selected.length);
    });
  }

  /** A photo of this product's own that no other product shows can be removed with it. */
  function removablePhoto(url: string): string | null {
    const others = products.filter((p) => p.slug !== start.slug && p.form);
    const shared = others.some((p) => p.form!.primaryImage === url || p.form!.gallery.includes(url));
    return url.startsWith('/images/products/') && !shared ? imageFile(url) : null;
  }

  async function save() {
    tried = true;
    errors = validate(form, categories.map((c) => c.slug), takenSlugs);
    problem = '';
    if (Object.keys(errors).length) {
      problem = 'Some things need fixing before this can be published. They are marked in red above.';
      return;
    }
    const changes: Change[] = [];
    const toSave = $state.snapshot(form) as ProductForm;
    if (photo) {
      toSave.primaryImage = `/images/products/${address}-${Date.now().toString(36)}.jpg`;
      changes.push({ path: imageFile(toSave.primaryImage), base64: photo.base64 });
      const old = removablePhoto(start.primaryImage);
      if (old) changes.push({ path: old, delete: true });
    }
    const file = toFile(toSave);
    changes.push({ path: file.path, text: file.text });
    saving = 'Publishing…';
    try {
      await onsave(changes, `${form.isNew ? 'Add' : 'Update'} ${toSave.name.trim()}`);
    } catch (e) {
      problem = messageOf(e);
    } finally {
      saving = '';
    }
  }

  async function remove() {
    const changes: Change[] = [{ path: toFile(start).path, delete: true }];
    const old = removablePhoto(start.primaryImage);
    if (old) changes.push({ path: old, delete: true });
    saving = 'Removing…';
    problem = '';
    try {
      await onsave(changes, `Remove ${start.name}`);
    } catch (e) {
      problem = messageOf(e);
    } finally {
      saving = '';
      confirmDelete = false;
    }
  }

  function leave() {
    if (dirty && !confirmLeave) confirmLeave = true;
    else onclose();
  }
</script>

<button type="button" class="quiet" onclick={leave} disabled={!!saving}>← All products</button>
<h1>{form.isNew ? 'New product' : start.name}</h1>
{#if address}<p class="hint">Page address: /shop/{address}{form.isNew ? '' : ' (this never changes, so links keep working)'}</p>{/if}

<form onsubmit={(e) => { e.preventDefault(); save(); }} novalidate>
  <div class="field" class:invalid={!!errors.name}>
    <label for="name">Name</label>
    <input id="name" type="text" bind:value={form.name} />
    {#if errors.name}<p class="error" role="alert">{errors.name}</p>{/if}
  </div>

  <div class="row">
    <div class="field" class:invalid={!!errors.category}>
      <label for="category">Category</label>
      <select id="category" bind:value={form.category}>
        <option value="" disabled>Choose…</option>
        {#each categories as c}<option value={c.slug}>{c.name}</option>{/each}
      </select>
      {#if errors.category}<p class="error" role="alert">{errors.category}</p>{/if}
    </div>
    <div class="field" class:invalid={!!errors.priceUsd}>
      <label for="price">Price</label>
      <div class="with-unit"><span>$</span><input id="price" type="text" inputmode="decimal" bind:value={form.priceUsd} /></div>
      {#if errors.priceUsd}<p class="error" role="alert">{errors.priceUsd}</p>{/if}
    </div>
  </div>

  <div class="row">
    <div class="field" class:invalid={!!errors.size}>
      <label for="size">Size</label>
      <p class="hint">Shown to shoppers, for example “40 g loose leaf”.</p>
      <input id="size" type="text" bind:value={form.size} />
      {#if errors.size}<p class="error" role="alert">{errors.size}</p>{/if}
    </div>
    <div class="field" class:invalid={!!errors.weightOz}>
      <label for="weight">Packed weight</label>
      <p class="hint">With its packaging. Used to work out shipping.</p>
      <div class="with-unit"><input id="weight" type="text" inputmode="decimal" bind:value={form.weightOz} /><span>oz</span></div>
      {#if errors.weightOz}<p class="error" role="alert">{errors.weightOz}</p>{/if}
    </div>
  </div>

  <label class="switch">
    <input type="checkbox" bind:checked={form.inStock} />
    <span><strong>Show in the shop</strong><span class="hint"><br />Untick to hide it, for example when it is sold out.</span></span>
  </label>
  <label class="switch">
    <input type="checkbox" bind:checked={form.featured} />
    <span><strong>Feature on the home page</strong></span>
  </label>

  <h2>Photo</h2>
  <div class="field">
    <div class="photo">
      {#if photo || currentImage}
        <img src={photo?.dataUrl ?? currentImage} alt="The product’s current look" />
      {:else}
        <div class="empty"></div>
      {/if}
      <div>
        <input bind:this={picker} type="file" accept="image/*" hidden onchange={pick} />
        <button type="button" onclick={() => picker.click()}>{photo ? 'Choose a different photo' : 'Choose a photo…'}</button>
        {#if photo}<button type="button" class="quiet" onclick={() => (photo = null)}>Keep the old one</button>{/if}
        <p class="hint">Any photo from this computer. It is resized for you.</p>
        {#if photoProblem}<p class="error" role="alert">{photoProblem}</p>{/if}
      </div>
    </div>
  </div>

  <h2>About it</h2>
  <div class="field">
    <label for="description">Description</label>
    <p class="hint">Leave an empty line between paragraphs.</p>
    <div class="toolbar">
      <button type="button" class="small" onclick={() => wrap('**')}><strong>Bold</strong></button>
      <button type="button" class="small" onclick={() => wrap('*')}><em>Italic</em></button>
    </div>
    <textarea id="description" rows="7" bind:this={descriptionBox} bind:value={form.description}></textarea>
  </div>

  <div class="field" class:invalid={!!errors.usage}>
    <label for="usage">How to use it</label>
    <textarea id="usage" rows="3" bind:value={form.usage}></textarea>
    {#if errors.usage}<p class="error" role="alert">{errors.usage}</p>{/if}
  </div>

  <ListField label="Ingredients" bind:items={form.ingredients} error={errors.ingredients} addLabel="Add an ingredient" />
  <ListField label="Botanical names" bind:items={form.botanicalNames} hint="Optional. The Latin names, in the same order as the ingredients." addLabel="Add a botanical name" />
  <ListField label="Cautions" bind:items={form.cautions} error={errors.cautions}
    hint="Required. Cover pregnancy and nursing, allergies, and medicines it may interact with." addLabel="Add a caution" />
  <ListField label="Tags" bind:items={form.tags} hint="Optional. Short words shoppers might look for, like “sleep”." addLabel="Add a tag" />

  {#if claims.length}
    <div class="notice warn" role="status">
      <strong>Check the wording.</strong> The text uses {claims.map((c) => `“${c}”`).join(', ')}.
      Herbal products may not be described as treating, curing or preventing an illness.
      You can still publish, but consider words like “supports” or “traditionally used for”.
    </div>
  {/if}

  {#if !form.isNew}
    <h2>Remove</h2>
    {#if confirmDelete}
      <div class="notice error">
        <p>Remove <strong>{start.name}</strong> from the shop? Its page will stop working.</p>
        <button type="button" class="danger" disabled={!!saving} onclick={remove}>Yes, remove it</button>
        <button type="button" onclick={() => (confirmDelete = false)}>No, keep it</button>
      </div>
    {:else}
      <p class="hint">To hide a product for a while, untick “Show in the shop” instead.</p>
      <button type="button" class="danger" disabled={!!saving} onclick={() => (confirmDelete = true)}>Remove this product…</button>
    {/if}
  {/if}

  {#if problem}<div class="notice error" role="alert">{problem}</div>{/if}

  <div class="actions">
    {#if confirmLeave}
      <span>Leave without publishing your changes?</span>
      <button type="button" class="danger" onclick={onclose}>Leave</button>
      <button type="button" onclick={() => (confirmLeave = false)}>Stay</button>
    {:else}
      <button type="submit" class="primary" disabled={!!saving || !dirty}>{saving || (form.isNew ? 'Publish product' : 'Publish changes')}</button>
      <button type="button" onclick={leave} disabled={!!saving}>{dirty ? 'Cancel' : 'Back'}</button>
      <span class="spacer"></span>
      <span class="hint">{dirty ? 'Changes go live about two minutes after publishing.' : 'No changes yet.'}</span>
    {/if}
  </div>
</form>
