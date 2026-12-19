<script lang="ts">
  // "Check setup": one screen that says what is installed, who is signed in, where
  // the shop publishes to and how the last publish went. It changes nothing, so it
  // is safe to open at any time and to read out to whoever is helping.
  import { onMount } from 'svelte';
  import { api, messageOf, type CheckLine } from './lib/api';

  let { onclose }: { onclose: () => void } = $props();

  let lines = $state<CheckLine[] | null>(null);
  let problem = $state('');
  let copied = $state(false);

  async function load() {
    lines = null;
    problem = '';
    copied = false;
    try {
      lines = await api.checkSetup();
    } catch (e) {
      problem = messageOf(e);
    }
  }
  onMount(load);

  const mark = (ok: boolean | null) => (ok === true ? '✓' : ok === false ? '✗' : '·');
  const asText = () => (lines ?? []).map((l) => `${mark(l.ok)} ${l.label}: ${l.detail}`).join('\n');

  async function copy() {
    try {
      await navigator.clipboard.writeText(asText());
      copied = true;
    } catch {
      problem = 'Copying did not work. Select the text and copy it instead.';
    }
  }
</script>

<h1>Check setup</h1>
<p>Nothing on this screen changes anything.</p>

<div class="card">
  {#if lines}
    <ul class="checks">
      {#each lines as l}
        <li><span class="mark">{mark(l.ok)}</span><span><strong>{l.label}.</strong> {l.detail}</span></li>
      {/each}
    </ul>
  {:else if !problem}
    <p>Checking…</p>
  {/if}
  {#if problem}<div class="notice error" role="alert">{problem}</div>{/if}
</div>

<div class="actions">
  <button type="button" onclick={onclose}>Back to the shop</button>
  <button type="button" disabled={!lines} onclick={load}>Check again</button>
  <button type="button" disabled={!lines} onclick={copy}>{copied ? 'Copied' : 'Copy this report'}</button>
</div>
