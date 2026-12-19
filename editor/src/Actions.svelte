<script lang="ts">
  // The bar at the bottom of a form: publish, and a way out that asks before
  // throwing changes away.
  interface Props {
    dirty: boolean;
    saving: string;
    label: string;
    /** Leaves the form (a list behind it) or puts the values back (a settings page). */
    onleave: () => void;
    leaveLabel?: string;
    question?: string;
  }
  let { dirty, saving, label, onleave, leaveLabel = 'Back', question = 'Leave without publishing your changes?' }: Props = $props();
  let asking = $state(false);
</script>

<div class="actions">
  {#if asking}
    <span>{question}</span>
    <button type="button" class="danger" onclick={() => { asking = false; onleave(); }}>Yes</button>
    <button type="button" onclick={() => (asking = false)}>No</button>
  {:else}
    <button type="submit" class="primary" disabled={!!saving || !dirty}>{saving || label}</button>
    <button type="button" disabled={!!saving} onclick={() => (dirty ? (asking = true) : onleave())}>{dirty ? 'Cancel' : leaveLabel}</button>
    <span class="spacer"></span>
    <span class="hint">{dirty ? 'Changes go live about two minutes after publishing.' : 'No changes yet.'}</span>
  {/if}
</div>
