<script lang="ts">
  import { onMount } from 'svelte';

  interface Props {
    /** The server did not answer in time; offer a retry. */
    failed: boolean;
    /** When the wake-up began (epoch ms), so the clock survives re-opening. */
    startedAt: number;
    onRetry: () => void;
    onPlaySolo: () => void;
  }

  let { failed, startedAt, onRetry, onPlaySolo }: Props = $props();

  /** Typical free-tier cold start; the bar is an estimate, not real progress. */
  const EXPECTED_MS = 60_000;
  const CELLS = 10;

  let now = $state(Date.now());
  const elapsedMs = $derived(Math.max(0, now - startedAt));
  // Never fills the last cell: only a real reply from the server finishes the job.
  const filled = $derived(Math.min(CELLS - 1, Math.floor((elapsedMs / EXPECTED_MS) * CELLS)));
  let soloButton = $state<HTMLButtonElement | null>(null);

  onMount(() => {
    soloButton?.focus();
    const timer = setInterval(() => (now = Date.now()), 500);
    return () => clearInterval(timer);
  });
</script>

<div class="wake" role="dialog" aria-modal="true" aria-labelledby="wake-title" data-testid="wake">
  <div class="panel">
    <div class="well" class:stalled={failed} aria-hidden="true">
      <span class="block b1"></span>
      <span class="block b2"></span>
      <span class="block b3"></span>
      <span class="block b4"></span>
    </div>

    <h2 id="wake-title" role="status">
      {failed ? 'SERVER NOT RESPONDING' : 'WAKING THE BLOCKS'}
    </h2>

    {#if failed}
      <p>The server did not answer. Check your connection, then try again.</p>
    {:else}
      <p>The server sleeps when nobody is playing. This usually takes about a minute.</p>
      <div class="meter" aria-hidden="true">
        {#each { length: CELLS }, i (i)}
          <span class:on={i < filled} class:next={i === filled}></span>
        {/each}
      </div>
      <p class="clock">{Math.floor(elapsedMs / 1000)}s</p>
    {/if}

    <div class="actions">
      {#if failed}
        <button type="button" onclick={onRetry} data-testid="wake-retry">Try again</button>
      {/if}
      <button
        type="button"
        class="primary"
        bind:this={soloButton}
        onclick={onPlaySolo}
        data-testid="wake-solo"
      >
        Play solo meanwhile
      </button>
    </div>
  </div>
</div>

<style>
  .wake {
    position: fixed;
    inset: 0;
    z-index: 40;
    display: grid;
    place-items: center;
    padding: 16px;
    overflow: auto;
    background: rgb(5 6 10 / 96%);
  }

  .panel {
    width: min(420px, 100%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 16px;
    padding: 24px 20px;
    text-align: center;
    background: var(--coal);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
  }

  h2 {
    margin: 0;
    font-family: var(--font-display);
    font-size: 18px;
    letter-spacing: 0.04em;
    color: var(--cyan);
  }

  p {
    margin: 0;
    color: var(--dim);
    font-size: 14px;
    line-height: 1.65;
  }

  /* Four blocks dropping into one row, over and over. */
  .well {
    position: relative;
    width: 96px;
    height: 96px;
    border: 1px solid var(--line);
    border-top: 0;
    overflow: hidden;
    box-sizing: content-box;
  }

  .block {
    position: absolute;
    bottom: 0;
    width: 24px;
    height: 24px;
    border: 3px solid #000;
    animation: drop 2s steps(8, end) infinite backwards;
  }

  .b1 {
    left: 0;
    background: var(--cyan);
  }

  .b2 {
    left: 48px;
    background: var(--magenta);
    animation-delay: 0.25s;
  }

  .b3 {
    left: 24px;
    background: var(--yellow);
    animation-delay: 0.5s;
  }

  .b4 {
    left: 72px;
    background: var(--paper);
    animation-delay: 0.75s;
  }

  .stalled .block {
    animation: none;
    filter: grayscale(1) brightness(0.55);
  }

  @keyframes drop {
    0% {
      transform: translateY(-96px);
    }
    40%,
    85% {
      transform: translateY(0);
      opacity: 1;
    }
    100% {
      transform: translateY(0);
      opacity: 0;
    }
  }

  .meter {
    display: grid;
    grid-template-columns: repeat(10, 1fr);
    gap: 3px;
    width: 100%;
  }

  .meter span {
    height: 12px;
    background: var(--coal-2);
    border: 1px solid var(--line);
  }

  .meter .on {
    background: var(--cyan);
    border-color: var(--cyan);
  }

  .meter .next {
    animation: blink 1s steps(2, jump-none) infinite;
    background: var(--cyan);
  }

  @keyframes blink {
    to {
      opacity: 0.2;
    }
  }

  .clock {
    font-family: var(--font-display);
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.04em;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
  }

  button {
    background: var(--coal-2);
    color: var(--paper);
    border: 1px solid var(--line);
    padding: 9px 16px;
    cursor: pointer;
    font-family: var(--font-display);
    font-size: 13px;
    letter-spacing: 0.04em;
    border-radius: var(--radius-sm);
    font-weight: 600;
    text-transform: uppercase;
  }

  button.primary {
    background: var(--cyan);
    border-color: var(--cyan);
    color: var(--ink);
  }

  @media (prefers-reduced-motion: reduce) {
    .block,
    .meter .next {
      animation: none;
    }
  }
</style>
