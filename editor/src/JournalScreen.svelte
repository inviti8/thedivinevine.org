<script lang="ts">
  import { messageOf, type Change } from './lib/api';
  import type { Problems } from './lib/form';
  import { emptyPost, postToFile, validatePost, type JournalEntry, type JournalForm } from './lib/journal';
  import Actions from './Actions.svelte';
  import BodyField from './BodyField.svelte';
  import Field from './Field.svelte';

  interface Props {
    posts: JournalEntry[];
    busy: boolean;
    onsave: (changes: Change[], message: string) => Promise<void>;
    ondirty: (dirty: boolean) => void;
  }
  let { posts, busy, onsave, ondirty }: Props = $props();

  let start = $state<JournalForm | null>(null);
  let form = $state<JournalForm | null>(null);
  let locked = $state<JournalEntry | null>(null);
  let problems = $state<Problems>({});
  let tried = $state(false);
  let saving = $state('');
  let failure = $state('');
  let confirmRemove = $state(false);

  const dirty = $derived(!!form && JSON.stringify(form) !== JSON.stringify(start));
  const taken = $derived(posts.map((p) => p.slug));
  const newestFirst = $derived([...posts].sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title)));

  $effect(() => ondirty(dirty));
  $effect(() => {
    if (tried && form) {
      problems = validatePost(form, taken);
      if (!Object.keys(problems).length) failure = '';
    }
  });

  function open(next: JournalForm) {
    // Two separate copies: one to edit, one to compare against.
    start = $state.snapshot(next) as JournalForm;
    form = $state.snapshot(next) as JournalForm;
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
    problems = validatePost(form, taken);
    if (Object.keys(problems).length) {
      failure = 'Some things need fixing before this can be published. They are marked in red above.';
      return;
    }
    const file = postToFile($state.snapshot(form) as JournalForm);
    run('Publishing…', [{ path: file.path, text: file.text }], `${form.isNew ? 'Add' : 'Update'} journal post ${form.title.trim()}`);
  }

  const dayLabel = (day: string) =>
    day ? new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : '';
</script>

{#if form && start}
  <button type="button" class="quiet" disabled={!!saving || dirty} title={dirty ? "Publish or cancel your changes first" : ""} onclick={close}>← All posts</button>
  <h1>{form.isNew ? 'New journal post' : start.title}</h1>
  <form onsubmit={(e) => { e.preventDefault(); save(); }} novalidate>
    <Field label="Title" id="post-title" error={problems.title}>
      <input id="post-title" type="text" bind:value={form.title} />
    </Field>
    <Field label="Summary" id="post-excerpt" hint="A sentence or two, shown in the list of posts." error={problems.excerpt}>
      <textarea id="post-excerpt" rows="2" bind:value={form.excerpt}></textarea>
    </Field>
    <div class="row">
      <Field label="Date" id="post-date" error={problems.date}>
        <input id="post-date" type="date" bind:value={form.date} />
      </Field>
      <Field label="Written by" id="post-author" hint="Leave empty for “The Divine Vine”.">
        <input id="post-author" type="text" bind:value={form.author} />
      </Field>
    </div>
    <label class="switch">
      <input type="checkbox" bind:checked={form.shown} />
      <span><strong>Show on the site</strong><span class="hint"><br />Untick to keep it as a draft that only you can see here.</span></span>
    </label>
    <BodyField label="The post" id="post-body" bind:value={form.body} rows={14} error={problems.body} />

    {#if !form.isNew}
      <h2>Remove</h2>
      {#if confirmRemove}
        <div class="notice error">
          <p>Remove the post <strong>{start.title}</strong>? Its page will stop working.</p>
          <button type="button" class="danger" disabled={!!saving}
            onclick={() => run('Removing…', [{ path: postToFile(start!).path, delete: true }], `Remove journal post ${start!.title}`)}>Yes, remove it</button>
          <button type="button" onclick={() => (confirmRemove = false)}>No, keep it</button>
        </div>
      {:else}
        <p class="hint">To take a post down for a while, untick “Show on the site” instead.</p>
        <button type="button" class="danger" disabled={!!saving} onclick={() => (confirmRemove = true)}>Remove this post…</button>
      {/if}
    {/if}

    {#if failure}<div class="notice error" role="alert">{failure}</div>{/if}
    <Actions {dirty} {saving} label={form.isNew ? 'Publish post' : 'Publish changes'} onleave={close} />
  </form>
{:else if locked}
  <button type="button" class="quiet" onclick={close}>← All posts</button>
  <h1>{locked.title}</h1>
  <div class="notice warn">
    <p><strong>This post can’t be edited in the app.</strong></p>
    <p>{locked.readOnly}</p>
    <p>Ask the developer to change it. Nothing about it has been altered.</p>
  </div>
{:else}
  <div class="list-head">
    <h1>Journal</h1>
    <button type="button" class="primary" disabled={busy} onclick={() => open(emptyPost())}>+ Write a post</button>
  </div>
  <ul class="products">
    {#each newestFirst as p (p.path)}
      <li>
        <button type="button" class="product" disabled={busy} onclick={() => (p.form ? open(p.form) : (locked = p))}>
          <span class="name">{p.title}</span>
          <span class="meta">{dayLabel(p.date)}</span>
          {#if p.form}
            <span class="badge" class:off={!p.shown}>{p.shown ? 'On the site' : 'Draft'}</span>
          {:else}
            <span class="badge locked">Can’t be edited here</span>
          {/if}
        </button>
      </li>
    {:else}
      <li class="center">There are no posts yet.</li>
    {/each}
  </ul>
{/if}
