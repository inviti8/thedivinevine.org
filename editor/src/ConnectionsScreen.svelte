<script lang="ts">
  // "Connections": the settings the running site needs to take payments and send
  // email (docs/OPERATIONS.md "Secrets"). They are kept on Fly, not in the shop's
  // files. This screen shows which are set and replaces one at a time. A value is
  // never shown back: Fly doesn't give values out, so nor can the app.
  import { onMount } from 'svelte';
  import { api, messageOf, type Hosting, type SettingInfo } from './lib/api';
  import { CONNECTIONS, changedOn, generateSecret, tidy, type Connection } from './lib/connections';

  let { onclose }: { onclose: () => void } = $props();

  let hosting = $state<Hosting | null>(null);
  let listed = $state<SettingInfo[] | null>(null);
  let problem = $state('');
  let working = $state('');
  /** While Fly's sign-in page is waiting to be approved. */
  let signingIn = $state(false);
  let signInAddress = $state('');
  /** The setting being replaced, with what has been typed for it. */
  let open = $state<Connection | null>(null);
  let value = $state('');
  let fieldProblem = $state('');
  let sure = $state(false);
  let outcome = $state<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(null);

  const ready = $derived(!!hosting?.tool && !!hosting.account && !!hosting.app);
  const infoFor = (name: string) => listed?.find((s) => s.name === name) ?? null;
  const caution = $derived(open && value ? (open.caution?.(tidy(value)) ?? null) : null);

  async function load() {
    problem = '';
    listed = null;
    try {
      hosting = await api.hostingStatus();
      if (hosting.tool && hosting.account && hosting.app) listed = await api.settingsList();
    } catch (e) {
      problem = messageOf(e);
    }
  }
  onMount(load);

  async function run(label: string, work: () => Promise<void>) {
    working = label;
    problem = '';
    try {
      await work();
    } catch (e) {
      problem = messageOf(e);
    } finally {
      working = '';
    }
  }

  const install = () => run('Downloading Fly’s tool…', async () => { hosting = await api.flyInstall(); });

  async function signIn() {
    problem = '';
    signInAddress = '';
    try {
      await api.flySignInStart();
      signingIn = true;
      // If the browser didn't open, the tool prints the page's address a moment later.
      setTimeout(async () => { if (signingIn) signInAddress = (await api.flySignInAddress().catch(() => null)) ?? ''; }, 3000);
      hosting = await api.flySignInFinish();
      signingIn = false;
      await load();
    } catch (e) {
      const said = messageOf(e);
      problem = said === 'The sign-in was cancelled.' ? '' : said;
    } finally {
      signingIn = false;
    }
  }
  const cancelSignIn = () => api.flySignInCancel().catch(() => {});

  function begin(c: Connection) {
    open = c;
    value = '';
    fieldProblem = '';
    sure = false;
    outcome = null;
    problem = '';
  }
  function close() {
    open = null;
    value = ''; // don't keep a pasted value around once the form is shut
    sure = false;
    fieldProblem = '';
  }

  async function replace(c: Connection, next: string) {
    const clean = tidy(next);
    fieldProblem = c.check(clean) ?? '';
    if (fieldProblem) return;
    working = 'Changing the setting. The site restarts, which takes up to a minute…';
    problem = '';
    outcome = null;
    try {
      const done = await api.settingReplace(c.name, clean);
      close();
      outcome =
        done.healthy === false
          ? { kind: 'error', text: `“${c.title}” was changed, but the site has not answered since. Wait a minute and press “Check again”. If it stays down, see “The site is down” in the runbook.` }
          : { kind: 'ok', text: `“${c.title}” was changed${done.healthy ? ' and the site is back up' : ''}. To see it working: ${c.proof}` };
      listed = await api.settingsList().catch(() => listed);
    } catch (e) {
      problem = messageOf(e);
    } finally {
      working = '';
    }
  }
</script>

<h1>Connections</h1>
<p>What the site needs in order to take payments and send email. These are kept on the server, not in the shop’s files, and their values are never shown here.</p>

{#if hosting}
  <div class="card">
    <ul class="checks">
      <li><span class="mark">{hosting.tool ? '✓' : '✗'}</span>
        <span>
          {#if hosting.tool}Fly’s tool is installed.
          {:else}Fly’s tool is not installed. <button type="button" disabled={!!working} onclick={install}>Install it</button>{/if}
        </span></li>
      <li><span class="mark">{hosting.account ? '✓' : '✗'}</span>
        <span>
          {#if hosting.account}Signed in to Fly as <strong>{hosting.account}</strong>.
          {:else if !hosting.tool}Not signed in to Fly (the tool comes first).
          {:else if signingIn}Waiting for the sign-in to be approved in the browser…
          {:else}Not signed in to Fly. <button type="button" class="primary" disabled={!!working} onclick={signIn}>Sign in to Fly</button>{/if}
        </span></li>
      <li><span class="mark">{hosting.app ? '✓' : '✗'}</span>
        <span>{#if hosting.app}The shop’s server is <strong>{hosting.app}</strong>{hosting.site ? `, at ${hosting.site}` : ''}.{:else}{hosting.problem ?? 'The shop’s server could not be worked out.'}{/if}</span></li>
    </ul>
    {#if signingIn}
      <div class="notice warn" role="status">
        <p>Your browser has opened Fly’s sign-in page. Sign in there and approve; this screen moves on by itself.</p>
        {#if signInAddress}<p class="hint">If the page didn’t open, go to <code>{signInAddress}</code></p>{/if}
        <button type="button" onclick={cancelSignIn}>Cancel</button>
      </div>
    {/if}
    {#if hosting.readOnly && ready}<p class="hint">Test mode: the settings can be looked at here, but not changed.</p>{/if}
  </div>
{:else if !problem}
  <p>Checking…</p>
{/if}

{#if outcome}<div class="notice {outcome.kind}" role="status">{outcome.text}</div>{/if}
{#if working}<p role="status">{working}</p>{/if}
{#if problem}<div class="notice error" role="alert">{problem}</div>{/if}

{#if ready && listed}
  {#each CONNECTIONS as c (c.name)}
    {@const info = infoFor(c.name)}
    <div class="card">
      <div class="connection-head">
        <strong>{c.title}</strong>
        <span class="badge" class:off={!info}>{info ? 'Set' : 'Not set'}</span>
        {#if info && changedOn(info.changed)}<span class="hint">last changed {changedOn(info.changed)}</span>{/if}
        <span class="spacer"></span>
        {#if open !== c}<button type="button" class="small" disabled={!!working || hosting?.readOnly} onclick={() => begin(c)}>{info ? 'Replace…' : 'Set…'}</button>{/if}
      </div>
      <p class="hint">{c.purpose}</p>

      {#if open === c}
        <p><strong>{c.generated ? 'Before you do this' : 'Where to get the new value'}</strong></p>
        {#if c.steps.length > 1}
          <ol class="steps">{#each c.steps as step}<li>{step}</li>{/each}</ol>
        {:else}
          <p>{c.steps[0]}</p>
        {/if}
        <div class="notice warn"><strong>What happens:</strong> {c.effect}</div>

        {#if c.generated}
          <label class="switch">
            <input type="checkbox" bind:checked={sure} />
            <span>I understand that links in emails already sent will stop working.</span>
          </label>
          <div class="connection-actions">
            <button type="button" class="danger" disabled={!sure || !!working} onclick={() => replace(c, generateSecret())}>Make a new one and use it</button>
            <button type="button" disabled={!!working} onclick={close}>Cancel</button>
          </div>
        {:else}
          <div class="field" class:invalid={!!fieldProblem}>
            <label for="value-{c.name}">New value</label>
            <!-- A password field so the value isn't readable over a shoulder or in a screen share. -->
            <input id="value-{c.name}" type={c.secret ? 'password' : 'text'} autocomplete="off" spellcheck="false" autocapitalize="off"
              bind:value oninput={() => { fieldProblem = ''; sure = false; }} />
            {#if fieldProblem}<p class="error" role="alert">{fieldProblem}</p>{/if}
          </div>
          {#if caution}
            <label class="switch">
              <input type="checkbox" bind:checked={sure} />
              <span>{caution}</span>
            </label>
          {/if}
          <div class="connection-actions">
            <button type="button" class="primary" disabled={!value.trim() || !!working || (!!caution && !sure)} onclick={() => replace(c, value)}>Save and restart the site</button>
            <button type="button" disabled={!!working} onclick={close}>Cancel</button>
          </div>
        {/if}
      {/if}
    </div>
  {/each}
{/if}

<div class="actions">
  <button type="button" disabled={!!working} onclick={onclose}>Back to the shop</button>
  <button type="button" disabled={!!working || signingIn} onclick={load}>Check again</button>
</div>
