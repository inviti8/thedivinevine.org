<script lang="ts">
  import { onMount } from 'svelte';
  import { api, messageOf, type Change, type LastChange, type Status } from './lib/api';
  import { parseDoc } from './lib/mdx';
  import { PRODUCTS_DIR, emptyProduct, readProduct, type ProductEntry, type ProductForm } from './lib/products';
  import ProductEditor from './ProductEditor.svelte';
  import ProductList from './ProductList.svelte';
  import Setup from './Setup.svelte';

  type View = { name: 'list' } | { name: 'edit'; form: ProductForm } | { name: 'locked'; entry: ProductEntry };
  type Phase = 'starting' | 'setup' | 'loading' | 'ready' | 'unreachable';

  let status = $state<Status | null>(null);
  let phase = $state<Phase>('starting');
  let problem = $state('');
  let products = $state<ProductEntry[]>([]);
  let categories = $state<{ slug: string; name: string }[]>([]);
  let lastChange = $state<LastChange | null>(null);
  let view = $state<View>({ name: 'list' });
  let notice = $state<{ kind: 'ok' | 'error'; text: string } | null>(null);
  let busy = $state(false);

  onMount(start);

  async function start() {
    phase = 'starting';
    problem = '';
    try {
      status = await api.status();
      if (status.cloned) await load(true);
      else phase = 'setup';
    } catch (e) {
      problem = messageOf(e);
      phase = 'unreachable';
    }
  }

  /** Reads the shop's files into the screens; with `fresh`, fetches what is published first. */
  async function load(fresh: boolean) {
    if (fresh) {
      phase = 'loading';
      try {
        await api.sync();
      } catch (e) {
        problem = messageOf(e);
        phase = 'unreachable';
        return;
      }
    }
    const [productFiles, categoryFiles] = await Promise.all([
      api.listFiles(PRODUCTS_DIR),
      api.listFiles('src/content/categories'),
    ]);
    products = productFiles.map((f) => readProduct(f.path, f.text));
    categories = categoryFiles
      .map((f) => {
        const slug = f.path.slice(f.path.lastIndexOf('/') + 1).replace(/\.mdx$/, '');
        let name = slug;
        let order = 99;
        try {
          const { data } = parseDoc(f.text);
          if (typeof data.name === 'string') name = data.name;
          if (typeof data.order === 'number') order = data.order;
        } catch {
          // A category file the app can't read still counts as a category.
        }
        return { slug, name, order };
      })
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    lastChange = await api.lastChange().catch(() => null);
    phase = 'ready';
  }

  async function publish(changes: Change[], message: string) {
    busy = true;
    notice = null;
    try {
      const result = await api.save(changes, message);
      await load(false);
      view = { name: 'list' };
      notice = {
        kind: 'ok',
        text: result.changed
          ? `Published: ${message}. The shop will show it in about two minutes.`
          : 'Nothing was different, so nothing was published.',
      };
    } finally {
      busy = false;
    }
  }

  async function undo() {
    busy = true;
    notice = null;
    try {
      const undone = await api.undo();
      await load(false);
      notice = { kind: 'ok', text: `Undone: ${undone}. The shop will go back in about two minutes.` };
    } catch (e) {
      notice = { kind: 'error', text: messageOf(e) };
    } finally {
      busy = false;
    }
  }

  function open(entry: ProductEntry) {
    notice = null;
    view = entry.form ? { name: 'edit', form: entry.form } : { name: 'locked', entry };
  }
</script>

<header class="topbar">
  <span class="brand">The Divine Vine · Shop Editor</span>
  {#if status?.testRepo}<span class="test-flag">Test mode</span>{/if}
  <span class="spacer"></span>
  {#if status?.repo && phase === 'ready'}<span class="where">{status.testRepo ? 'practice shop' : status.repo}</span>{/if}
</header>

<main>
  {#if phase === 'starting' || phase === 'loading'}
    <p class="center">{phase === 'starting' ? 'Starting…' : 'Getting the latest version of the shop…'}</p>
  {:else if phase === 'unreachable'}
    <h1>The shop’s files can’t be reached</h1>
    <p>Check that this computer is connected to the internet, then try again.</p>
    <div class="notice error"><div class="detail">{problem}</div></div>
    <button type="button" class="primary" onclick={start}>Try again</button>
  {:else if phase === 'setup' && status}
    <Setup {status} onrecheck={start} onconnected={(s) => { status = s; load(true); }} />
  {:else if phase === 'ready'}
    {#if notice}<div class="notice {notice.kind}" role="status">{notice.text}</div>{/if}
    {#if view.name === 'list'}
      <ProductList {products} {categories} {lastChange} {busy} onopen={open} onundo={undo}
        onadd={() => { notice = null; view = { name: 'edit', form: emptyProduct('') }; }} />
    {:else if view.name === 'edit'}
      {#key view.form}
        <ProductEditor initial={view.form} {products} {categories} onsave={publish} onclose={() => (view = { name: 'list' })} />
      {/key}
    {:else}
      <button type="button" class="quiet" onclick={() => (view = { name: 'list' })}>← All products</button>
      <h1>{view.entry.name}</h1>
      <div class="notice warn">
        <p><strong>This product can’t be edited in the app.</strong></p>
        <p>{view.entry.readOnly}</p>
        <p>Ask the developer to change it. Nothing about it has been altered.</p>
      </div>
    {/if}
  {/if}
</main>
