<script lang="ts">
  import { onMount } from 'svelte';

  import type { MatchEndInfo, PlayerPublicState } from '@tetris/protocol';

  import TouchControls from '../components/TouchControls.svelte';
  import { drawBoard, drawMiniBoard } from '../game/render.js';
  import type { MatchController } from './match.js';

  interface Props {
    controller: MatchController;
    rematchVoted: boolean;
    opponentPresent: boolean;
    onRematch: () => void;
    onForfeit: () => void;
  }

  let { controller, rematchVoted, opponentPresent, onRematch, onForfeit }: Props = $props();

  let boardCanvas = $state<HTMLCanvasElement | null>(null);
  let opponentCanvas = $state<HTMLCanvasElement | null>(null);

  // The controller is a plain class; mirror the values the UI needs into
  // reactive state from the frame loop so Svelte actually re-renders.
  let live = $state(false);
  let countdown = $state(3);
  // Raw state: these are replaced wholesale from the controller, so proxying
  // them would break identity comparisons and deep-copy every snapshot.
  let result = $state.raw<MatchEndInfo | null>(null);
  let me = $state.raw<PlayerPublicState | null>(null);
  let opponent = $state.raw<PlayerPublicState | null>(null);

  const isVictory = $derived(result !== null && result.winnerId === me?.id);
  const isDraw = $derived(result !== null && result.winnerId === null);
  const resultTitle = $derived(
    result === null ? '' : isDraw ? 'DRAW' : isVictory ? 'VICTORY' : 'DEFEAT',
  );
  function touchDown(code: string, now: number): void {
    controller.keyDown(code, now);
  }

  function touchUp(code: string): void {
    controller.keyUp(code);
  }

  const resultReason = $derived.by(() => {
    if (result === null) return '';
    if (result.reason === 'draw') return 'Both boards topped out.';
    if (result.reason === 'forfeit') {
      return isVictory ? 'Opponent left the match.' : 'You left the match.';
    }
    return isVictory ? 'Opponent topped out.' : 'You topped out.';
  });

  onMount(() => {
    let rafId = 0;

    const frame = (now: number) => {
      controller.tick(now);

      const nextLive = controller.live;
      if (nextLive !== live) live = nextLive;
      if (nextLive) {
        const nextCountdown = controller.remainingCountdown();
        if (nextCountdown !== countdown) countdown = nextCountdown;
      }
      if (controller.result !== result) result = controller.result;
      if (controller.me !== me) me = controller.me;
      if (controller.opponent !== opponent) opponent = controller.opponent;

      const boardCtx = boardCanvas?.getContext('2d');
      if (boardCtx) drawBoard(boardCtx, controller.state);

      const oppCtx = opponentCanvas?.getContext('2d');
      if (oppCtx && opponent !== null) {
        drawMiniBoard(oppCtx, opponent.board, opponent.activeCells, opponent.activeType);
      }

      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);

    const onKeyDown = (e: KeyboardEvent) => {
      if (controller.keyDown(e.code, performance.now())) e.preventDefault();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      controller.keyUp(e.code);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  });
</script>

<div class="match" data-testid="mp-match">
  <div class="board-column">
    <div class="bezel">
      <canvas
        bind:this={boardCanvas}
        data-testid="mp-game-board"
        width="600"
        height="1200"
        aria-label="Your board"
      ></canvas>

      {#if result !== null}
        <div class="overlay" data-testid="mp-result">
          <h2
            class="result-title"
            class:victory={isVictory}
            class:defeat={!isVictory && !isDraw}
            data-testid="mp-result-title"
          >
            {resultTitle}
          </h2>
          <p class="result-reason">{resultReason}</p>
          <p class="result-stats">
            <span>YOU {(me?.score ?? 0).toLocaleString()} PTS</span>
            <span>OPP {(opponent?.score ?? 0).toLocaleString()} PTS</span>
          </p>
          <div class="result-actions">
            <button
              class="btn primary"
              onclick={onRematch}
              disabled={rematchVoted || !opponentPresent}
              data-testid="mp-rematch"
            >
              {rematchVoted ? 'WAITING…' : 'REMATCH'}
            </button>
            <button class="btn" onclick={onForfeit} data-testid="mp-forfeit">LEAVE</button>
          </div>
          {#if !opponentPresent}
            <p class="result-reason">Opponent left — rematch unavailable.</p>
          {/if}
        </div>
      {:else if !live}
        <div class="overlay" data-testid="mp-countdown">
          <h2 class="count-title">{countdown > 0 ? countdown : 'GO'}</h2>
          <p class="result-reason">Match starts when the count hits zero.</p>
        </div>
      {/if}
    </div>
    {#if result === null && live}
      <TouchControls onKeyDown={touchDown} onKeyUp={touchUp} />
    {/if}
  </div>

  <aside class="rail">
    <section class="box">
      <h2 class="label">You</h2>
      <dl class="stats-list">
        <div>
          <dt>SCORE</dt>
          <dd data-testid="mp-my-score">{(me?.score ?? 0).toLocaleString()}</dd>
        </div>
        <div>
          <dt>LINES</dt>
          <dd>{me?.lines ?? 0}</dd>
        </div>
        <div>
          <dt>LEVEL</dt>
          <dd>{me?.level ?? 1}</dd>
        </div>
        <div>
          <dt>INCOMING</dt>
          <dd class:threat={(me?.incomingGarbage ?? 0) > 0} data-testid="mp-incoming">
            {me?.incomingGarbage ?? 0}
          </dd>
        </div>
      </dl>
    </section>

    <section class="box">
      <h2 class="label">Opponent</h2>
      <canvas
        bind:this={opponentCanvas}
        data-testid="mp-opponent-board"
        width="200"
        height="400"
        class="opp-board"
        aria-label="Opponent board"
      ></canvas>
      <dl class="stats-list compact">
        <div>
          <dt>SCORE</dt>
          <dd data-testid="mp-opp-score">{(opponent?.score ?? 0).toLocaleString()}</dd>
        </div>
        <div>
          <dt>LINES</dt>
          <dd>{opponent?.lines ?? 0}</dd>
        </div>
      </dl>
    </section>

    {#if result === null}
      <section class="box box-actions">
        <button class="btn" onclick={onForfeit} data-testid="mp-forfeit">FORFEIT</button>
      </section>
    {/if}
  </aside>
</div>

<style>
  .match {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 240px;
    gap: clamp(12px, 1.6vw, 22px);
    margin-top: 18px;
    align-items: start;
  }

  .board-column {
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  .bezel {
    position: relative;
    width: min(440px, 100%, 40dvh);
    padding: 8px;
    background: #000;
    border: 2px solid var(--line);
    box-shadow:
      0 0 0 2px #000,
      0 10px 0 rgb(0 0 0 / 45%),
      0 0 70px rgb(79 245 240 / 9%);
  }

  .bezel canvas {
    display: block;
    width: 100%;
    height: auto;
    border: 2px solid #131728;
    image-rendering: pixelated;
  }

  .bezel::after {
    content: '';
    position: absolute;
    inset: 8px;
    pointer-events: none;
    background: repeating-linear-gradient(0deg, rgb(0 0 0 / 16%) 0 1px, transparent 1px 3px);
  }

  .rail {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .box {
    background: var(--coal);
    border: 2px solid #000;
    box-shadow:
      inset 0 0 0 2px var(--line),
      0 4px 0 #000;
    padding: 12px;
  }

  .label {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 10px;
    font-family: var(--font-display);
    font-weight: 400;
    font-size: 11px;
    letter-spacing: 0.22em;
    color: var(--dim);
  }

  .label::before {
    content: '';
    width: 7px;
    height: 7px;
    background: var(--magenta);
    flex: none;
  }

  .stats-list {
    margin: 0;
    display: grid;
    gap: 7px;
  }

  .stats-list div {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
  }

  .stats-list dt {
    font-size: 10px;
    letter-spacing: 0.2em;
    color: var(--dim);
  }

  .stats-list dd {
    margin: 0;
    font-family: var(--font-display);
    font-size: 15px;
    letter-spacing: 0.08em;
    color: var(--paper);
    font-variant-numeric: tabular-nums;
  }

  .stats-list dd.threat {
    color: var(--magenta);
  }

  .stats-list.compact {
    margin-top: 8px;
  }

  .opp-board {
    display: block;
    width: 100%;
    height: auto;
    border: 2px solid #131728;
    image-rendering: pixelated;
  }

  .overlay {
    position: absolute;
    inset: 8px;
    z-index: 2;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    padding: 20px;
    text-align: center;
    background: rgb(5 6 10 / 94%);
    border: 2px solid var(--line);
  }

  .result-title,
  .count-title {
    margin: 0;
    font-family: var(--font-display);
    font-weight: 700;
    letter-spacing: 0.14em;
  }

  .result-title {
    font-size: clamp(22px, 5vw, 30px);
    color: var(--yellow);
  }

  .result-title.victory {
    color: var(--cyan);
  }

  .result-title.defeat {
    color: var(--magenta);
  }

  .count-title {
    font-size: clamp(48px, 12vw, 84px);
    color: var(--cyan);
    text-shadow:
      3px 0 0 rgb(255 92 240 / 45%),
      -3px 0 0 rgb(79 245 240 / 45%);
  }

  .result-reason {
    margin: 0;
    color: var(--dim);
    font-size: 12px;
    line-height: 1.6;
  }

  .result-stats {
    margin: 0;
    display: flex;
    gap: 18px;
    font-size: 11px;
    letter-spacing: 0.14em;
    color: var(--paper);
  }

  .result-actions {
    display: flex;
    gap: 8px;
  }

  .btn {
    background: var(--coal-2);
    color: var(--paper);
    border: 2px solid var(--line);
    padding: 9px 18px;
    font-family: var(--font-display);
    font-size: 11px;
    letter-spacing: 0.14em;
    cursor: pointer;
    box-shadow: 0 3px 0 #000;
  }

  .btn:hover:not(:disabled) {
    border-color: var(--cyan);
    color: var(--cyan);
  }

  .btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .btn.primary {
    background: var(--cyan);
    border-color: var(--cyan);
    color: var(--ink);
  }

  .btn.primary:hover:not(:disabled) {
    background: #9ffcf8;
    color: var(--ink);
  }

  .box-actions .btn {
    width: 100%;
  }

  @media (max-width: 900px), (pointer: coarse) {
    .match {
      grid-template-columns: 1fr;
    }

    .board-column {
      order: -1;
    }

    .bezel {
      width: min(430px, 92vw, 34dvh);
    }

    .rail {
      flex-direction: row;
      flex-wrap: wrap;
    }

    .rail .box {
      flex: 1 1 140px;
    }
  }
</style>
