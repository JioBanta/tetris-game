<script lang="ts">
  import { getEngineInfo } from '@tetris/engine';

  const engine = getEngineInfo();
</script>

<main>
  <h1>TETRIS</h1>
  <p class="tagline">Phase 1 — project shell</p>
  <p class="status">
    Workspace wiring OK · engine <span class="version">v{engine.version}</span> · gameplay arrives in
    Phase 2+
  </p>
</main>

<style>
  main {
    min-height: 100dvh;
    display: grid;
    place-content: center;
    gap: 0.5rem;
    text-align: center;
    padding: 1.5rem;
  }

  h1 {
    margin: 0;
    font-size: clamp(2.5rem, 10vw, 5rem);
    letter-spacing: 0.18em;
    color: var(--color-accent);
    text-shadow: 0 0 24px rgb(0 229 255 / 45%);
  }

  .tagline {
    margin: 0;
    color: var(--color-text-dim);
    letter-spacing: 0.3em;
    text-transform: uppercase;
    font-size: 0.8rem;
  }

  .status {
    margin: 0.75rem 0 0;
    color: var(--color-text);
  }

  .version {
    color: var(--color-accent);
    font-variant-numeric: tabular-nums;
  }
</style>
