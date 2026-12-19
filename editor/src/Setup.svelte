<script lang="ts">
  // First run (docs/EDITOR.md §5): the tools, the GitHub sign-in, and which
  // repository the app publishes to. Each step that can be done for her has a button.
  import { api, messageOf, type Candidate, type Status } from './lib/api';

  interface Props {
    status: Status;
    onconnected: (status: Status) => void;
    onrecheck: () => void;
    onstatus: (status: Status) => void;
  }
  let { status, onconnected, onrecheck, onstatus }: Props = $props();

  const DEVICE_PAGE = 'github.com/login/device';

  let candidates = $state<Candidate[] | null>(null);
  let working = $state('');
  let problem = $state('');
  /** The one-time code, while GitHub is waiting for it to be typed in. */
  let code = $state('');

  const ready = $derived(status.testRepo ? !!status.git : !!status.git && !!status.gh && !!status.login);
  const ownCopy = $derived(candidates?.find((c) => status.login && c.repo.toLowerCase().startsWith(status.login.toLowerCase() + '/')));

  $effect(() => {
    if (ready && !status.testRepo && candidates === null) findShop();
  });

  function findShop() {
    api.candidates().then((c) => (candidates = c), (e) => (problem = messageOf(e)));
  }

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

  const installGh = () => run('Downloading the GitHub tool…', async () => onstatus(await api.installGh()));
  const installGit = () => run('Asking macOS to install Git…', async () => {
    await api.installGit();
    problem = 'macOS has opened a window offering to install the tools Git comes with. Accept it, wait for it to finish, then press “Check again”.';
  });

  async function signIn() {
    problem = '';
    try {
      code = await api.signInStart();
      const next = await api.signInFinish();
      candidates = null;
      onstatus(next);
    } catch (e) {
      // Pressing Cancel ends the wait with this message; that is not a problem to report.
      const said = messageOf(e);
      problem = said === 'The sign-in was cancelled.' ? '' : said;
    } finally {
      code = '';
    }
  }

  const cancelSignIn = () => api.signInCancel().catch(() => {});

  const connect = (repo: string) => run('Downloading the shop’s files…', async () => onconnected(await api.connect(repo)));

  const makeCopy = () => run('Making your own copy of the shop on GitHub…', async () => {
    const repo = await api.createFork();
    working = 'Downloading the shop’s files…';
    onconnected(await api.connect(repo));
  });
</script>

<h1>Set up the editor</h1>
<p>This needs doing once on this computer.</p>

<div class="card">
  <ul class="checks">
    <li><span class="mark">{status.git ? '✓' : '✗'}</span>
      <span>
        {#if status.git}Git is installed ({status.git}).
        {:else}Git is not installed. <button type="button" disabled={!!working} onclick={installGit}>Install Git</button>{/if}
      </span></li>
    {#if !status.testRepo}
      <li><span class="mark">{status.gh ? '✓' : '✗'}</span>
        <span>
          {#if status.gh}The GitHub tool is installed.
          {:else}The GitHub tool is not installed. <button type="button" disabled={!!working} onclick={installGh}>Install it</button>{/if}
        </span></li>
      <li><span class="mark">{status.login ? '✓' : '✗'}</span>
        <span>
          {#if status.login}Signed in to GitHub as <strong>{status.login}</strong>.
          {:else if !status.gh}Not signed in to GitHub (the GitHub tool comes first).
          {:else if code}Waiting for the code to be entered on GitHub…
          {:else}Not signed in to GitHub. <button type="button" class="primary" disabled={!!working} onclick={signIn}>Sign in to GitHub</button>{/if}
        </span></li>
    {/if}
  </ul>

  {#if code}
    <div class="notice warn" role="status">
      <p>Your browser has opened GitHub’s sign-in page. Type this code there, then approve:</p>
      <p class="code">{code}</p>
      <p class="hint">If the page didn’t open, go to <code>{DEVICE_PAGE}</code>. This screen moves on by itself once GitHub has the code.</p>
      <button type="button" onclick={cancelSignIn}>Cancel</button>
    </div>
  {:else}
    <button type="button" disabled={!!working} onclick={onrecheck}>Check again</button>
  {/if}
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
          {:else if c === ownCopy}<span class="hint"> Your own copy of the shop.</span>{/if}
        </p>
      {/each}
      {#if !ownCopy}
        <p>
          <button type="button" class={candidates.some((c) => c.canPublish) ? '' : 'primary'} disabled={!!working} onclick={makeCopy}>Make my own copy of the shop</button>
          <span class="hint"> Creates {status.login}/thedivinevine.org on GitHub, which you own.</span>
        </p>
      {/if}
    {/if}
  </div>
{/if}

{#if working}<p role="status">{working}</p>{/if}
{#if problem}<div class="notice error" role="alert">{problem}</div>{/if}

<p class="hint">The app keeps its files in <code>{status.dataDir}</code></p>
