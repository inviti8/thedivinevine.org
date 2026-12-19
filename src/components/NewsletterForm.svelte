<script lang="ts">
  const UNAVAILABLE = 'Signup is temporarily unavailable. Please try again shortly.';

  let email = $state('');
  let website = $state(''); // honeypot: hidden from people, filled by bots
  let sending = $state(false);
  let sent = $state(false);
  let error = $state('');

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    sending = true;
    error = '';
    try {
      const res = await fetch('/api/newsletter/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, website }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || UNAVAILABLE);
      sent = true;
    } catch (err) {
      error = err instanceof Error && err.message !== 'Failed to fetch' ? err.message : UNAVAILABLE;
    } finally {
      sending = false;
    }
  }
</script>

{#if sent}
  <p role="status" class="text-parchment">Almost there — check your inbox for a link to confirm your subscription.</p>
{:else}
  <form onsubmit={submit} class="mx-auto flex max-w-md flex-col gap-3 sm:flex-row">
    <label for="newsletter-email" class="sr-only">Email address</label>
    <input
      id="newsletter-email"
      type="email"
      class="field"
      placeholder="you@example.com"
      bind:value={email}
      required
      maxlength="254"
      autocomplete="email"
    />
    <div class="hidden" aria-hidden="true">
      <label for="newsletter-website">Leave this field empty</label>
      <input id="newsletter-website" bind:value={website} tabindex="-1" autocomplete="off" />
    </div>
    <button class="btn btn-primary shrink-0" disabled={sending}>{sending ? 'Joining…' : 'Subscribe'}</button>
  </form>
  {#if error}
    <p class="mt-3 text-sm text-mauve" role="alert">{error}</p>
  {/if}
{/if}
