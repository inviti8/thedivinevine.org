<script lang="ts">
  // First run and "Check setup": what is installed, who is signed in, and which
  // repository the app publishes to. (The guided sign-in and making a fork come
  // in a later step; see docs/EDITOR.md §5.)
  import { api, messageOf, type Candidate, type Status } from './lib/api';

  interface Props {
    status: Status;
    onconnected: (status: Status) => void;
    onrecheck: () => void;
  }
  let { status, onconnected, onrecheck }: Props = $props();

  let candidates = $state<Candidate[] | null>(null);
  let working = $state('');
  let problem = $state('');

  const ready = $derived(status.testRepo ? !!status.git : !!status.git && !!status.gh && !!status.login);

  $effect(() => {
    if (ready && !status.testRepo && candidates === null) {
      api.candidates().then((c) => (candidates = c), (e) => (problem = messageOf(e)));
    }
  });

  async function connect(repo: string) {
    working = 'Downloading the shop’s files…';
    problem = '';
    try {
      onconnected(await api.connect(repo));
    } catch (e) {
      problem = messageOf(e);
    } finally {
      working = '';
    }
  }
</script>

<h1>Set up the editor</h1>
<p>This needs doing once on this computer.</p>

<div class="card">
  <ul class="checks">
    <li><span class="mark">{status.git ? '✓' : '✗'}</span>
      <span>{status.git ? `Git is installed (${status.git}).` : 'Git is not installed. Install it, then press “Check again”.'}</span></li>
    {#if !status.testRepo}
      <li><span class="mark">{status.gh ? '✓' : '✗'}</span>
        <span>{status.gh ? 'The GitHub tool is installed.' : 'The GitHub tool (gh) is not installed. Install it from cli.github.com, then press “Check again”.'}</span></li>
      <li><span class="mark">{status.login ? '✓' : '✗'}</span>
        <span>{#if status.login}Signed in to GitHub as <strong>{status.login}</strong>.{:else}Not signed in to GitHub. Open a terminal, run <code>gh auth login</code>, then press “Check again”.{/if}</span></li>
    {/if}
  </ul>
  <button type="button" onclick={onrecheck}>Check again</button>
</div>

{#if ready}
  <div class="card">
    {#if status.testRepo}
      <p><strong>Test mode.</strong> This copy of the app publishes to a practice repository on this computer, not to the real shop:</p>
      <p><code>{status.repo}</code></p>
      <button type="button" class="primary" disabled={!!working} onclick={() => connect('')}>Download the practice shop</button>
    {:else if candidates === null && !problem}
      <p>Looking for your shop on GitHub…</p>
    {:else if candidates}
      <p><strong>Which repository holds your shop?</strong></p>
      {#each candidates as c}
        <p>
          <button type="button" class="primary" disabled={!c.canPublish || !!working} onclick={() => connect(c.repo)}>Use {c.repo}</button>
          {#if !c.canPublish}<span class="hint"> You can read this one but not publish to it.</span>
          {:else if c.isFork}<span class="hint"> Your own copy of the shop.</span>{/if}
        </p>
      {:else}
        <p>No copy of the shop was found on your GitHub account. Ask the developer to set one up.</p>
      {/each}
    {/if}
    {#if working}<p>{working}</p>{/if}
  </div>
{/if}

{#if problem}<div class="notice error" role="alert">{problem}</div>{/if}

<p class="hint">The app keeps its files in <code>{status.dataDir}</code></p>
