<script lang="ts">
  /**
   * Quiet, still decoration behind the cabinet: a soft glow in the level colour
   * and a faint block grid. Nothing moves, so it never competes with the board.
   */
  let { tint }: { tint: string } = $props();
</script>

<div style:--tint={tint} aria-hidden="true" data-testid="backdrop"></div>

<style>
  div {
    position: fixed;
    inset: 0;
    z-index: -1;
    pointer-events: none;
    background: radial-gradient(
      42rem 48rem at 50% 56%,
      color-mix(in srgb, var(--tint) 9%, transparent),
      transparent 70%
    );
  }

  div::before {
    content: '';
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(rgb(167 169 196 / 6%) 1px, transparent 1px),
      linear-gradient(90deg, rgb(167 169 196 / 6%) 1px, transparent 1px);
    background-size: 34px 34px;
    mask-image: radial-gradient(60% 70% at 50% 50%, #000, transparent);
  }
</style>
