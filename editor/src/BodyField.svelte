<script lang="ts">
  // A box for longer text: paragraphs, with buttons for bold and italic.
  interface Props { label: string; id: string; value: string; hint?: string; error?: string; rows?: number }
  let { label, id, value = $bindable(), hint = 'Leave an empty line between paragraphs.', error = '', rows = 7 }: Props = $props();
  let box: HTMLTextAreaElement;

  /** Puts ** or * around the selected words. */
  function wrap(mark: string) {
    const { selectionStart: from, selectionEnd: to } = box;
    const selected = value.slice(from, to) || 'text';
    value = value.slice(0, from) + mark + selected + mark + value.slice(to);
    queueMicrotask(() => {
      box.focus();
      box.setSelectionRange(from + mark.length, from + mark.length + selected.length);
    });
  }
</script>

<div class="field" class:invalid={!!error}>
  <label for={id}>{label}</label>
  {#if hint}<p class="hint">{hint}</p>{/if}
  <div class="toolbar">
    <button type="button" class="small" onclick={() => wrap('**')}><strong>Bold</strong></button>
    <button type="button" class="small" onclick={() => wrap('*')}><em>Italic</em></button>
  </div>
  <textarea {id} {rows} bind:this={box} bind:value></textarea>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</div>
