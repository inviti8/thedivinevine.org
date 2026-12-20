<script lang="ts">
  import { onMount } from 'svelte';
  import { api, messageOf, type Change, type Deploy, type LastChange, type Status, type UpdateInfo } from './lib/api';
  import { CATEGORIES_DIR, readCategory, type CategoryEntry } from './lib/categories';
  import { JOURNAL_DIR, readPost, type JournalEntry } from './lib/journal';
  import { PRODUCTS_DIR, readProduct, type ProductEntry } from './lib/products';
  import { BOOKING_FILE, SHOP_FILE } from './lib/settings';
  import BookingScreen from './BookingScreen.svelte';
  import CategoriesScreen from './CategoriesScreen.svelte';
  import CheckScreen from './CheckScreen.svelte';
  import ConnectionsScreen from './ConnectionsScreen.svelte';
  import JournalScreen from './JournalScreen.svelte';
  import ProductsScreen from './ProductsScreen.svelte';
  import Setup from './Setup.svelte';
  import ShippingScreen from './ShippingScreen.svelte';

  type Phase = 'starting' | 'setup' | 'loading' | 'ready' | 'unreachable';
  const SECTIONS = [
    { id: 'products', label: 'Products' },
    { id: 'categories', label: 'Categories' },
    { id: 'journal', label: 'Journal' },
    { id: 'shipping', label: 'Shipping' },
    { id: 'booking', label: 'Booking' },
  ] as const;
  type Section = (typeof SECTIONS)[number]['id'];

  let status = $state<Status | null>(null);
  let phase = $state<Phase>('starting');
  let problem = $state('');
  let products = $state<ProductEntry[]>([]);
  let categories = $state<CategoryEntry[]>([]);
  let posts = $state<JournalEntry[]>([]);
  let settings = $state<Record<string, string>>({});
  let lastChange = $state<LastChange | null>(null);
  let section = $state<Section>('products');
  /** Bumped after each publish so the open screen starts again from its list. */
  let round = $state(0);
  let dirty = $state(false);
  let wanted = $state<Section | null>(null);
  let notice = $state<{ kind: 'ok' | 'error'; text: string } | null>(null);
  let busy = $state(false);
  /** Improvements to the site from the developer that this shop doesn't have yet. */
  let update = $state<UpdateInfo | null>(null);
  let confirmingUpdate = $state(false);
  let checking = $state(false);
  /** The screen for the server's settings (payments, email), which sits outside the shop's sections like Check setup does. */
  let connecting = $state(false);
  /** Where the most recent publish has got to on its way to the live site. */
  let deploy = $state<Deploy | null>(null);
  let following = 0;

  const FOLLOW_EVERY_MS = 15_000;
  const FOLLOW_FOR_MS = 20 * 60_000;

  /** Asks GitHub every so often how the publish of `commit` is going, until it ends one way or the other. */
  async function follow(commit: string) {
    const mine = ++following;
    deploy = null;
    const until = Date.now() + FOLLOW_FOR_MS;
    while (mine === following && Date.now() < until) {
      try {
        const now = await api.deployStatus(commit);
        if (mine !== following) return;
        if (!now) return; // test mode: nothing is deployed
        deploy = now;
        if (now.state === 'live' || now.state === 'checked' || now.state === 'failed') return;
      } catch {
        // A dropped connection shouldn't end the watch; try again next time round.
      }
      await new Promise((r) => setTimeout(r, FOLLOW_EVERY_MS));
    }
    if (mine === following && deploy && (deploy.state === 'waiting' || deploy.state === 'running')) {
      deploy = { ...deploy, state: 'failed', detail: 'Publishing is taking much longer than usual. Open “Check setup” in a while to see how it ended.' };
    }
  }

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
    const [productFiles, categoryFiles, journalFiles, dataFiles] = await Promise.all([
      api.listFiles(PRODUCTS_DIR),
      api.listFiles(CATEGORIES_DIR),
      api.listFiles(JOURNAL_DIR),
      api.listFiles('src/data'),
    ]);
    products = productFiles.map((f) => readProduct(f.path, f.text));
    categories = categoryFiles
      .map((f) => readCategory(f.path, f.text))
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    posts = journalFiles.map((f) => readPost(f.path, f.text));
    settings = Object.fromEntries(dataFiles.map((f) => [f.path, f.text]));
    lastChange = await api.lastChange().catch(() => null);
    phase = 'ready';
    // Looked up in the background: the shop is usable while this runs, and a failure here is not worth a message.
    if (fresh) api.updateCheck().then((u) => (update = u && u.count ? u : null), () => {});
  }

  async function installUpdate() {
    busy = true;
    notice = null;
    confirmingUpdate = false;
    try {
      await api.updateInstall();
      update = null;
      following++;
      deploy = null;
      await load(false);
      round += 1;
      notice = { kind: 'ok', text: 'The site update is installed. The site will switch to it in a few minutes.' };
    } catch (e) {
      notice = { kind: 'error', text: messageOf(e) };
    } finally {
      busy = false;
    }
  }

  async function publish(changes: Change[], message: string) {
    busy = true;
    notice = null;
    try {
      const result = await api.save(changes, message);
      if (result.changed) follow(result.commit);
      await load(false);
      dirty = false;
      round += 1;
      notice = {
        kind: 'ok',
        text: result.changed
          ? `Published: ${message}.${status?.testRepo ? '' : ' It takes a few minutes to reach the site; this screen will say when it has.'}`
          : 'Nothing was different, so nothing was published.',
      };
      window.scrollTo(0, 0);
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
      following++;
      deploy = null;
      round += 1;
      notice = { kind: 'ok', text: `Undone: ${undone}. The site will go back in about two minutes.` };
    } catch (e) {
      notice = { kind: 'error', text: messageOf(e) };
    } finally {
      busy = false;
    }
  }

  function go(next: Section) {
    if (dirty && next !== section) {
      wanted = next;
      return;
    }
    wanted = null;
    notice = null;
    dirty = false;
    section = next;
    round += 1;
  }
</script>

<header class="topbar">
  <span class="brand">The Divine Vine · Shop Editor</span>
  {#if status?.testRepo}<span class="test-flag">Test mode</span>{/if}
  <span class="spacer"></span>
  {#if status?.repo && phase === 'ready'}<span class="where">{status.testRepo ? 'practice shop' : status.repo}</span>{/if}
  {#if phase === 'ready' && !checking}<button type="button" class="quiet" disabled={busy} onclick={() => (connecting = !connecting)}>{connecting ? 'Back to the shop' : 'Connections'}</button>{/if}
  {#if phase === 'ready' && !connecting}<button type="button" class="quiet" disabled={busy} onclick={() => (checking = !checking)}>{checking ? 'Back to the shop' : 'Check setup'}</button>{/if}
</header>

{#if phase === 'ready' && !checking && !connecting}
  <nav class="tabs" aria-label="Sections">
    {#each SECTIONS as s}
      <button type="button" class:current={section === s.id} aria-current={section === s.id ? 'page' : undefined}
        disabled={busy} onclick={() => go(s.id)}>{s.label}</button>
    {/each}
  </nav>
{/if}

<main>
  {#if phase === 'starting' || phase === 'loading'}
    <p class="center">{phase === 'starting' ? 'Starting…' : 'Getting the latest version of the shop…'}</p>
  {:else if phase === 'unreachable'}
    <h1>The shop’s files can’t be reached</h1>
    <p>Check that this computer is connected to the internet, then try again.</p>
    <div class="notice error"><div class="detail">{problem}</div></div>
    <button type="button" class="primary" onclick={start}>Try again</button>
  {:else if phase === 'setup' && status}
    <Setup {status} onrecheck={start} onstatus={(s) => (status = s)} onconnected={(s) => { status = s; load(true); }} />
  {:else if phase === 'ready' && checking}
    <CheckScreen onclose={() => (checking = false)} />
  {:else if phase === 'ready' && connecting}
    <ConnectionsScreen onclose={() => (connecting = false)} />
  {:else if phase === 'ready'}
    {#if wanted}
      <div class="notice warn" role="alert">
        <p>You have changes here that are not published. Leave them behind?</p>
        <button type="button" class="danger" onclick={() => { dirty = false; go(wanted!); }}>Yes, leave</button>
        <button type="button" onclick={() => (wanted = null)}>No, stay</button>
      </div>
    {/if}
    {#if update}
      <div class="notice warn">
        <p><strong>A site update is available.</strong> It improves how the site works; your products, posts, photos and settings stay as they are.</p>
        <ul>{#each update.notes as note}<li>{note}</li>{/each}</ul>
        {#if confirmingUpdate}
          <p>{dirty ? 'You have changes on this screen that are not published; installing will leave them behind. ' : ''}Install the update now?</p>
          <button type="button" class="primary" disabled={busy} onclick={installUpdate}>Yes, install it</button>
          <button type="button" disabled={busy} onclick={() => (confirmingUpdate = false)}>Not now</button>
        {:else}
          <button type="button" disabled={busy} onclick={() => (confirmingUpdate = true)}>Install update</button>
        {/if}
      </div>
    {/if}
    {#if notice}<div class="notice {notice.kind}" role="status">{notice.text}</div>{/if}
    {#if deploy}
      <div class="notice {deploy.state === 'live' ? 'ok' : deploy.state === 'failed' ? 'error' : 'warn'}" role="status">
        {deploy.detail}
        {#if deploy.state === 'failed'}<div class="detail">Your change is saved. “Undo last change” takes it back out. For whoever is helping: {deploy.url ?? 'see Check setup'}</div>{/if}
      </div>
    {/if}
    {#key round}
      {#if section === 'products'}
        <ProductsScreen {products} categories={categories.map((c) => ({ slug: c.slug, name: c.name }))} {lastChange} {busy}
          onsave={publish} onundo={undo} ondirty={(d) => (dirty = d)} />
      {:else if section === 'categories'}
        <CategoriesScreen {categories} {products} {busy} onsave={publish} ondirty={(d) => (dirty = d)} />
      {:else if section === 'journal'}
        <JournalScreen {posts} {busy} onsave={publish} ondirty={(d) => (dirty = d)} />
      {:else if section === 'shipping'}
        <ShippingScreen source={settings[SHOP_FILE] ?? null} onsave={publish} ondirty={(d) => (dirty = d)} />
      {:else}
        <BookingScreen source={settings[BOOKING_FILE] ?? null} onsave={publish} ondirty={(d) => (dirty = d)} />
      {/if}
    {/key}
  {/if}
</main>
