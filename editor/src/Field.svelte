<script lang="ts">
  // A labelled field with its hint and its problem, if any.
  import type { Snippet } from 'svelte';
  interface Props { label: string; id?: string; hint?: string; error?: string; children: Snippet }
  let { label, id, hint = '', error = '', children }: Props = $props();
</script>

<div class="field" class:invalid={!!error}>
  {#if id}<label for={id}>{label}</label>{:else}<span class="label">{label}</span>{/if}
  {#if hint}<p class="hint">{hint}</p>{/if}
  {@render children()}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</div>
