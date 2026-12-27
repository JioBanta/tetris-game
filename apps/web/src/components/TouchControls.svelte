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
  <button
    type="button"
    class="key word area-hold"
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
  <button
    type="button"
    class="key area-ccw"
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
    class="key area-cw"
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
    class="key area-left"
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
    class="key area-right"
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
  <button
    type="button"
    class="key area-soft"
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
    class="key primary word area-drop"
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
</div>

<style>
  /* Shown only on touch-capable devices; keyboard layout is unchanged. */
  .deck {
    display: none;
    width: min(440px, 94vw);
    margin: 12px auto 0;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    grid-template-areas:
      'hold hold ccw cw'
      'left right soft drop';
    gap: 6px;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }

  @media (pointer: coarse), (hover: none) {
    .deck {
      display: grid;
    }
  }

  .area-hold {
    grid-area: hold;
  }
  .area-ccw {
    grid-area: ccw;
  }
  .area-cw {
    grid-area: cw;
  }
  .area-left {
    grid-area: left;
  }
  .area-right {
    grid-area: right;
  }
  .area-soft {
    grid-area: soft;
  }
  .area-drop {
    grid-area: drop;
  }

  .key {
    min-width: 0;
    min-height: 58px;
    padding: 4px 6px;
    background: var(--coal-2);
    color: var(--paper);
    border: 1px solid var(--line);
    font-family: var(--font-display);
    font-size: 15px;
    letter-spacing: 0.04em;
    white-space: nowrap;
    overflow: hidden;
    border-radius: var(--radius-sm);
    font-weight: 600;
    text-transform: uppercase;
    touch-action: none;
    cursor: pointer;
  }

  .key.word {
    font-size: 14px;
    letter-spacing: 0.04em;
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

  @media (prefers-reduced-motion: reduce) {
    .key:active {
      transform: none;
    }
  }
</style>
