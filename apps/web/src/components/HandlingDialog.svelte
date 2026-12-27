<script lang="ts">
  import { SOFT_DROP_FACTORS } from '@tetris/engine';
  import { onMount } from 'svelte';

  import { ARR_RANGE, DAS_RANGE, DEFAULT_HANDLING, type Handling } from '../game/handling.js';

  interface Props {
    handling: Handling;
    onChange: (next: Handling) => void;
    onClose: () => void;
  }

  let { handling, onChange, onClose }: Props = $props();

  const SPEED_NAMES = ['Slow', 'Normal', 'Fast', 'Instant'];
  let dialog: HTMLDialogElement;

  // A modal <dialog> traps focus, closes on Escape and restores focus itself.
  onMount(() => dialog.showModal());

  function set(patch: Partial<Handling>): void {
    onChange({ ...handling, ...patch });
  }
</script>

<dialog
  bind:this={dialog}
  onclose={onClose}
  aria-labelledby="handling-title"
  data-testid="handling-panel"
>
  <h2 id="handling-title">CONTROLS</h2>

  <label>
    <span>SLIDE DELAY <output>{handling.dasMs} ms</output></span>
    <input
      type="range"
      min={DAS_RANGE.min}
      max={DAS_RANGE.max}
      step="1"
      value={handling.dasMs}
      oninput={(e) => set({ dasMs: Number(e.currentTarget.value) })}
      data-testid="handling-das"
    />
    <small>How long you hold left or right before the piece starts sliding.</small>
  </label>

  <label>
    <span>SLIDE REPEAT <output>{handling.arrMs} ms</output></span>
    <input
      type="range"
      min={ARR_RANGE.min}
      max={ARR_RANGE.max}
      step="1"
      value={handling.arrMs}
      oninput={(e) => set({ arrMs: Number(e.currentTarget.value) })}
      data-testid="handling-arr"
    />
    <small>Time between steps while sliding. 0 jumps straight to the wall.</small>
  </label>

  <label>
    <span>SOFT DROP</span>
    <select
      value={handling.softDropFactor}
      onchange={(e) => set({ softDropFactor: Number(e.currentTarget.value) })}
      data-testid="handling-soft"
    >
      {#each SOFT_DROP_FACTORS as factor, i (factor)}
        <option value={factor}>{SPEED_NAMES[i]}</option>
      {/each}
    </select>
  </label>

  <small>Saved in this browser. In 2P, changes apply from your next match.</small>

  <div class="actions">
    <button type="button" onclick={() => onChange({ ...DEFAULT_HANDLING })}>Reset</button>
    <button type="button" class="primary" onclick={() => dialog.close()}>Done</button>
  </div>
</dialog>

<style>
  dialog {
    width: min(420px, 94vw);
    padding: 18px;
    color: var(--paper);
    background: var(--coal);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    font-size: 13px;
    letter-spacing: 0.04em;
  }

  dialog[open] {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  dialog::backdrop {
    background: rgb(3 3 8 / 72%);
  }

  h2 {
    margin: 0;
    font-family: var(--font-display);
    font-weight: 400;
    font-size: 14px;
    letter-spacing: 0.08em;
    color: var(--cyan);
  }

  label {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  label span {
    display: flex;
    justify-content: space-between;
  }

  output {
    color: var(--cyan);
    font-variant-numeric: tabular-nums;
  }

  small {
    color: var(--dim);
    line-height: 1.5;
  }

  input {
    accent-color: var(--cyan);
  }

  select,
  button {
    background: var(--coal-2);
    color: var(--paper);
    border: 1px solid var(--line);
    padding: 7px 12px;
    font-family: var(--font-display);
    font-size: 13px;
  }

  button {
    cursor: pointer;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  button.primary {
    background: var(--cyan);
    border-color: var(--cyan);
    color: var(--ink);
  }
</style>
