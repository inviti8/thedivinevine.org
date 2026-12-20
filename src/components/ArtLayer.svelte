<script lang="ts">
  // The canvas the art layer draws on (DESIGN.md §5): fixed over the whole
  // viewport, never in the way of a click. Base.astro mounts it once and keeps it
  // across page changes, so the animation carries on as the visitor moves around.
  import { onMount } from 'svelte';
  import type { ArtHost } from '~/art/host';
  import { scene } from '~/art/scene';
  import { artLayerOn } from '~/art/toggle';

  let canvas = $state<HTMLCanvasElement>();
  let shown = $state(false);

  onMount(() => {
    // The site-wide switch, unless this browser was given ?art=on or ?art=off.
    if (!canvas || !artLayerOn(scene.enabled)) return;
    let host: ArtHost | null = null;
    let gone = false;

    // A still picture instead of motion for people who ask for less of it, and for
    // devices that are saving data or have little to spare.
    const connection = (navigator as { connection?: { saveData?: boolean } }).connection;
    const still =
      matchMedia('(prefers-reduced-motion: reduce)').matches || connection?.saveData === true || (navigator.hardwareConcurrency ?? 4) <= 2;

    // Three.js is fetched here, after the page is usable, and only if the layer is on.
    import('~/art/host')
      .then(({ createArtHost }) => createArtHost(canvas!, scene, { still }))
      .then((created) => {
        if (gone) return created.dispose();
        host = created;
        shown = true;
      })
      .catch((err) => console.warn('[art] the art layer is off:', err)); // no WebGL: the site is simply without it

    const onPage = () => host?.setRoute(location.pathname);
    const onTrigger = (e: Event) => {
      const { asset, state } = (e as CustomEvent<{ asset?: string; state?: string }>).detail ?? {};
      if (asset && state) host?.trigger(asset, state);
    };
    document.addEventListener('astro:page-load', onPage);
    document.addEventListener('art:trigger', onTrigger);
    return () => {
      gone = true;
      document.removeEventListener('astro:page-load', onPage);
      document.removeEventListener('art:trigger', onTrigger);
      host?.dispose();
    };
  });
</script>

<canvas bind:this={canvas} class="art-layer" class:shown aria-hidden="true"></canvas>
