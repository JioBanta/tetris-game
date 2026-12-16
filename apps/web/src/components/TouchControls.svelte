<script lang="ts">
  import { onMount } from 'svelte';

  import { PointerKeyMap } from '../game/pointerKeys.js';

  interface Props {
    onKeyDown: (code: string, now: number) => void;
    onKeyUp: (code: string) => void;
  }

  let { onKeyDown, onKeyUp }: Props = $props();

  const pointers = new PointerKeyMap();

  function down(event: PointerEvent): void {
    event.preventDefault();
    const target = event.currentTarget as HTMLElement;
    const code = target.dataset['code'];
    if (code === undefined) return;
    if (!pointers.down(event.pointerId, code)) return;
    try {
      target.setPointerCapture(event.pointerId);
    } catch {
      // Capture is a nicety (release outside the button still lands here).
    }
    onKeyDown(code, performance.now());
  }

  function up(event: PointerEvent): void {
    event.preventDefault();
    const code = pointers.up(event.pointerId);
    if (code !== null) onKeyUp(code);
  }

  function suppress(event: Event): void {
    event.preventDefault();
  }

  function releaseAll(): void {
    for (const code of pointers.releaseAll()) onKeyUp(code);
  }

  onMount(() => {
    window.addEventListener('blur', releaseAll);
    return () => {
      window.removeEventListener('blur', releaseAll);
      releaseAll();
    };
  });
</script>

<div
  class="deck"
  data-testid="touch-deck"
  role="group"
  aria-label="Touch controls"
  oncontextmenu={suppress}
>
  <div class="cluster">
    <button
      type="button"
      class="key"
      data-code="ArrowLeft"
      data-testid="touch-left"
      aria-label="Move left"
      onpointerdown={down}
      onpointerup={up}
      onpointercancel={up}
      onlostpointercapture={up}
    >
      ◀
    </button>
    <button
      type="button"
      class="key"
      data-code="ArrowRight"
      data-testid="touch-right"
      aria-label="Move right"
      onpointerdown={down}
      onpointerup={up}
      onpointercancel={up}
      onlostpointercapture={up}
    >
      ▶
    </button>
  </div>
  <div class="cluster">
    <button
      type="button"
      class="key"
      data-code="KeyZ"
      data-testid="touch-rotate-ccw"
      aria-label="Rotate counter-clockwise"
      onpointerdown={down}
      onpointerup={up}
      onpointercancel={up}
      onlostpointercapture={up}
    >
      ↺
    </button>
    <button
      type="button"
      class="key"
      data-code="ArrowUp"
      data-testid="touch-rotate-cw"
      aria-label="Rotate clockwise"
      onpointerdown={down}
      onpointerup={up}
      onpointercancel={up}
      onlostpointercapture={up}
    >
      ↻
    </button>
    <button
      type="button"
      class="key"
      data-code="ArrowDown"
      data-testid="touch-soft"
      aria-label="Soft drop"
      onpointerdown={down}
      onpointerup={up}
      onpointercancel={up}
      onlostpointercapture={up}
    >
      ▼
    </button>
    <button
      type="button"
      class="key primary word"
      data-code="Space"
      data-testid="touch-drop"
      aria-label="Hard drop"
      onpointerdown={down}
      onpointerup={up}
      onpointercancel={up}
      onlostpointercapture={up}
    >
      DROP
    </button>
    <button
      type="button"
      class="key word"
      data-code="KeyC"
      data-testid="touch-hold"
      aria-label="Hold piece"
      onpointerdown={down}
      onpointerup={up}
      onpointercancel={up}
      onlostpointercapture={up}
    >
      HOLD
    </button>
  </div>
</div>

<style>
  /* Shown only on touch-capable devices; keyboard layout is unchanged. */
  .deck {
    display: none;
    width: min(440px, 94vw);
    margin: 14px auto 0;
    gap: 8px;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }

  @media (pointer: coarse), (hover: none) {
    .deck {
      display: flex;
    }
  }

  .cluster {
    display: flex;
    gap: 6px;
    flex: 1 1 0;
    min-width: 0;
  }

  .key {
    flex: 1 1 0;
    min-width: 0;
    min-height: 56px;
    padding: 4px 1px;
    background: var(--coal-2);
    color: var(--paper);
    border: 2px solid var(--line);
    font-family: var(--font-display);
    font-size: 12px;
    letter-spacing: 0.04em;
    white-space: nowrap;
    overflow: hidden;
    box-shadow: 0 4px 0 #000;
    touch-action: none;
    cursor: pointer;
  }

  .key.word {
    font-size: 10px;
    letter-spacing: 0;
  }

  .key:active {
    transform: translateY(2px);
    box-shadow: 0 2px 0 #000;
    border-color: var(--cyan);
    color: var(--cyan);
  }

  .key.primary {
    background: var(--cyan);
    border-color: var(--cyan);
    color: var(--ink);
  }

  .key.primary:active {
    color: var(--ink);
  }
</style>
