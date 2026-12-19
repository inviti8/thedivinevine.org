<script lang="ts">
  const UNAVAILABLE = 'The contact form is temporarily unavailable. Please email us instead.';

  let name = $state('');
  let email = $state('');
  let message = $state('');
  let website = $state(''); // honeypot: hidden from people, filled by bots
  let sending = $state(false);
  let sent = $state(false);
  let error = $state('');

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    sending = true;
    error = '';
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, email, message, website }),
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
  <p role="status"><strong>Thank you — your message is on its way.</strong> We usually reply within two business days.</p>
{:else}
  <form onsubmit={submit} class="space-y-4">
    <div>
      <label for="contact-name" class="eyebrow">Name</label>
      <input id="contact-name" class="field mt-1" bind:value={name} required maxlength="100" autocomplete="name" />
    </div>
    <div>
      <label for="contact-email" class="eyebrow">Email</label>
      <input id="contact-email" type="email" class="field mt-1" bind:value={email} required maxlength="254" autocomplete="email" />
    </div>
    <div>
      <label for="contact-message" class="eyebrow">Message</label>
      <textarea id="contact-message" class="field mt-1" rows="6" bind:value={message} required maxlength="5000"></textarea>
    </div>
    <div class="hidden" aria-hidden="true">
      <label for="contact-website">Leave this field empty</label>
      <input id="contact-website" bind:value={website} tabindex="-1" autocomplete="off" />
    </div>
    {#if error}
      <p class="text-sm font-bold" role="alert">{error}</p>
    {/if}
    <button class="btn btn-primary" disabled={sending}>{sending ? 'Sending…' : 'Send message'}</button>
  </form>
{/if}
