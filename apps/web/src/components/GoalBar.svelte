<script lang="ts">
  import type { GoalStatus } from '../game/variants.js';

  interface Props {
    goal: GoalStatus;
    /** Consecutive line-clearing locks. */
    combo: number;
    backToBack: boolean;
    /** The record being chased, when there is one. */
    target?: string | null;
  }

  let { goal, combo, backToBack, target = null }: Props = $props();
</script>

<div class="goal" class:urgent={goal.urgent} data-testid="goal">
  <div class="row">
    <span>{goal.label}</span>
    <span class="chips">
      {#if combo >= 2}
        {#key combo}<span class="chip combo">COMBO ×{combo - 1}</span>{/key}
      {/if}
      {#if backToBack}<span class="chip b2b">B2B</span>{/if}
    </span>
    <span class="value">{goal.value}</span>
  </div>
  <div class="track" aria-hidden="true">
    <div class="fill" style:width="{goal.progress * 100}%"></div>
  </div>
  {#if target !== null}
    <div class="target" data-testid="target">{target}</div>
  {/if}
</div>

<style>
  .goal {
    width: var(--well-width);
    margin-bottom: 8px;
    font-family: var(--font-display);
    font-size: 13px;
    letter-spacing: 0.04em;
    color: var(--dim);
  }

  .target {
    margin-top: 4px;
    text-align: right;
    color: var(--yellow);
    font-variant-numeric: tabular-nums;
  }

  .row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    min-height: 20px;
  }

  .value {
    color: var(--paper);
    font-variant-numeric: tabular-nums;
  }

  .chips {
    display: flex;
    gap: 6px;
  }

  .chip {
    padding: 0 6px;
    border: 2px solid currentcolor;
    animation: pop 260ms ease-out;
  }

  .combo {
    color: var(--yellow);
  }

  .b2b {
    color: var(--magenta);
  }

  .track {
    height: 6px;
    background: var(--coal-2);
    border: 1px solid var(--line);
  }

  .fill {
    height: 100%;
    background: var(--cyan);
  }

  .urgent .value {
    color: #ff4d5e;
  }

  .urgent .fill {
    background: #ff4d5e;
  }

  @keyframes pop {
    from {
      transform: scale(1.35);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .chip {
      animation: none;
    }
  }
</style>
