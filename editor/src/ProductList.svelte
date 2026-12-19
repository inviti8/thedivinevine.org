<script lang="ts">
  import type { LastChange } from './lib/api';
  import { priceLabel, type ProductEntry } from './lib/products';

  interface Props {
    products: ProductEntry[];
    categories: { slug: string; name: string }[];
    lastChange: LastChange | null;
    busy: boolean;
    onopen: (entry: ProductEntry) => void;
    onadd: () => void;
    onundo: () => void;
  }
  let { products, categories, lastChange, busy, onopen, onadd, onundo }: Props = $props();

  let search = $state('');
  let confirmUndo = $state(false);

  const categoryName = (slug: string) => categories.find((c) => c.slug === slug)?.name ?? slug;
  const shown = $derived(
    products
      .filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase()))
      .sort((a, b) => a.name.localeCompare(b.name))
  );
</script>

<div class="list-head">
  <h1>Products</h1>
  <button type="button" class="primary" onclick={onadd} disabled={busy}>+ Add a product</button>
</div>

{#if products.length > 6}
  <input type="search" placeholder="Find a product…" bind:value={search} aria-label="Find a product" />
{/if}

<ul class="products">
  {#each shown as p (p.path)}
    <li>
      <button type="button" class="product" onclick={() => onopen(p)} disabled={busy}>
        <span class="name">{p.name}</span>
        {#if p.form}
          <span class="meta">{categoryName(p.form.category)} · {priceLabel(p.form.priceUsd)}</span>
          {#if p.form.featured}<span class="badge star">Featured</span>{/if}
          <span class="badge" class:off={!p.form.inStock}>{p.form.inStock ? 'In the shop' : 'Hidden'}</span>
        {:else}
          <span class="badge locked">Can’t be edited here</span>
        {/if}
      </button>
    </li>
  {:else}
    <li class="center">{products.length ? 'No product matches that.' : 'There are no products yet.'}</li>
  {/each}
</ul>

{#if lastChange?.canUndo}
  <div class="card">
    <p>Last change published from this app: <strong>{lastChange.description}</strong></p>
    {#if confirmUndo}
      <p>Undo it? The shop goes back to how it was before that change.</p>
      <button type="button" class="danger" disabled={busy} onclick={() => { confirmUndo = false; onundo(); }}>Yes, undo it</button>
      <button type="button" onclick={() => (confirmUndo = false)}>No, keep it</button>
    {:else}
      <button type="button" disabled={busy} onclick={() => (confirmUndo = true)}>Undo last change</button>
    {/if}
  </div>
{/if}
