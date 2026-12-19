<script lang="ts">
  // A list of short texts with add and remove buttons (ingredients, cautions, tags).
  interface Props {
    label: string;
    items: string[];
    hint?: string;
    error?: string;
    addLabel?: string;
    placeholder?: string;
  }
  let { label, items = $bindable(), hint = '', error = '', addLabel = 'Add another', placeholder = '' }: Props = $props();

  function remove(index: number) {
    items = items.filter((_, i) => i !== index);
  }
</script>

<div class="field" class:invalid={!!error}>
  <span class="label">{label}</span>
  {#if hint}<p class="hint">{hint}</p>{/if}
  <div class="items">
    {#each items as _, i}
      <div class="item">
        <input type="text" bind:value={items[i]} {placeholder} aria-label={`${label} ${i + 1}`} />
        <button type="button" class="small" onclick={() => remove(i)} aria-label={`Remove ${label.toLowerCase()} ${i + 1}`}>Remove</button>
      </div>
    {/each}
  </div>
  <button type="button" class="quiet" onclick={() => (items = [...items, ''])}>+ {addLabel}</button>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</div>
