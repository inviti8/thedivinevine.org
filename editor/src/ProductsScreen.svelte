<script lang="ts">
  import type { Change, LastChange } from './lib/api';
  import { emptyProduct, type ProductEntry, type ProductForm } from './lib/products';
  import ProductEditor from './ProductEditor.svelte';
  import ProductList from './ProductList.svelte';

  interface Props {
    products: ProductEntry[];
    categories: { slug: string; name: string }[];
    lastChange: LastChange | null;
    busy: boolean;
    onsave: (changes: Change[], message: string) => Promise<void>;
    onundo: () => void;
    ondirty: (dirty: boolean) => void;
  }
  let { products, categories, lastChange, busy, onsave, onundo, ondirty }: Props = $props();

  type View = { name: 'list' } | { name: 'edit'; form: ProductForm } | { name: 'locked'; entry: ProductEntry };
  let view = $state<View>({ name: 'list' });

  function close() {
    ondirty(false);
    view = { name: 'list' };
  }
</script>

{#if view.name === 'list'}
  <ProductList {products} {categories} {lastChange} {busy} {onundo}
    onopen={(entry) => (view = entry.form ? { name: 'edit', form: entry.form } : { name: 'locked', entry })}
    onadd={() => (view = { name: 'edit', form: emptyProduct('') })} />
{:else if view.name === 'edit'}
  <ProductEditor initial={view.form} {products} {categories} {onsave} {ondirty} onclose={close} />
{:else}
  <button type="button" class="quiet" onclick={close}>← All products</button>
  <h1>{view.entry.name}</h1>
  <div class="notice warn">
    <p><strong>This product can’t be edited in the app.</strong></p>
    <p>{view.entry.readOnly}</p>
    <p>Ask the developer to change it. Nothing about it has been altered.</p>
  </div>
{/if}
