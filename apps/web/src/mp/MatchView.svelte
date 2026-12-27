<script lang="ts">
  import { onMount } from 'svelte';

  import type { MatchEndInfo, PlayerPublicState } from '@tetris/protocol';

  import type { GameEvent } from '@tetris/engine';

  import TouchControls from '../components/TouchControls.svelte';
  import { FeedbackQueue, cuesFromEvents, type Cue } from '../game/feedback.js';
  import { drawBoard, drawMiniBoard } from '../game/render.js';
  import { BoardFx, BoardSnapshot } from '../game/fx.js';
  import { isAudioDialogOpen } from '../game/audio.js';
  import { playSound } from '../game/sound.js';
  import { setMusicDanger, setMusicLevel, setMusicScene } from '../game/music.js';
  import type { MatchController } from './match.js';

  interface Props {
    controller: MatchController;
    rematchVoted: boolean;
    opponentPresent: boolean;
    opponentConnected: boolean;
    onRematch: () => void;
    onForfeit: () => void;
  }

  let {
    controller,
    rematchVoted,
    opponentPresent,
    opponentConnected,
    onRematch,
    onForfeit,
  }: Props = $props();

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
  // Presentation-only feedback (raw state: replaced by identity, never mutated).
  let cue = $state.raw<Cue | null>(null);
  let flash = $state.raw<{ id: number; kind: 'line' | 'tetris'; at: number } | null>(null);
  const cueQueue = new FeedbackQueue();
  let flashSeq = 0;
  // Board juice (particles/shake/collapse) — presentation only, off under reduced motion.
  const reducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fx = new BoardFx({ enabled: !reducedMotion });
  const snapshot = new BoardSnapshot();
  let bezelEl = $state<HTMLDivElement | null>(null);
  let danger = $state(false);
  let lastShake = '';
  let lastIncoming = 0;
  let evaluatedResult: MatchEndInfo | null = null;

  /** Accepted local action hook (predicted moves/rotations only; snapshots never trigger it). */
  function handleAction(action: string, info: { moved: boolean; rotated: boolean }): void {
    if ((action === 'moveLeft' || action === 'moveRight') && info.moved) playSound('move');
    else if (action === 'rotateCw' && info.rotated) playSound('rotateCw');
    else if (action === 'rotateCcw' && info.rotated) playSound('rotateCcw');
    else if (action === 'softDropOn') playSound('softDrop');
  }

  function handleEvents(events: GameEvent[]): void {
    if (events.length === 0) return;
    const nowMs = performance.now();
    fx.onEvents(events, snapshot.rows, nowMs);
    for (const spec of cuesFromEvents(events)) cueQueue.push(spec, nowMs);
    const hasImpact = events.some(
      (event) => event.type === 'hardDrop' || event.type === 'lock' || event.type === 'hold',
    );
    for (const event of events) {
      if (event.type === 'lineClear') {
        const big = event.lines === 4 || event.spin !== undefined;
        flash = { id: (flashSeq += 1), kind: big ? 'tetris' : 'line', at: nowMs };
        if (big) playSound('tetris');
        else playSound('clear', event.lines);
        if (event.comboBonus > 0) {
          playSound('combo', Math.max(1, controller.state.comboStreak - 1));
        }
      } else if (event.type === 'tSpin') {
        playSound('combo', 1);
      } else if (event.type === 'levelUp') {
        playSound('level');
      } else if (event.type === 'hardDrop') {
        playSound('hardDrop');
      } else if (event.type === 'lock') {
        playSound('lock');
      } else if (event.type === 'hold') {
        playSound('hold');
      } else if (event.type === 'spawn' && !hasImpact) {
        playSound('spawn');
      }
    }
  }

  // Own identity comes from the controller, not from snapshots: a match that
  // ends before the first snapshot still resolves VICTORY/DEFEAT correctly.
  const myId = $derived(controller.myId);
  const isVictory = $derived(result !== null && result.winnerId === myId);
  const isDraw = $derived(result !== null && result.winnerId === null);
  const finalScores = $derived.by(() => {
    const stats = result?.stats ?? [];
    const myScore = me?.score ?? stats.find((s) => s.id === myId)?.score ?? 0;
    const oppId = stats.find((s) => s.id !== myId)?.id;
    const oppFromStats = oppId === undefined ? 0 : (stats.find((s) => s.id === oppId)?.score ?? 0);
    const oppScore = opponent?.score ?? oppFromStats;
    return { myScore, oppScore };
  });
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
    let prevLive = false;
    let prevCountdown = 0;
    let lastSoftY: number | null = null;
    controller.onAction = handleAction;
    setMusicScene('versus');

    const frame = (now: number) => {
      controller.tick(now);

      const nextLive = controller.live;
      if (nextLive !== live) live = nextLive;
      if (nextLive) {
        if (!prevLive && controller.result === null) {
          playSound('go');
          fx.reset();
        }
        prevLive = true;
        prevCountdown = 0;
        const nextCountdown = controller.remainingCountdown();
        if (nextCountdown !== countdown) countdown = nextCountdown;
      } else {
        const rem = controller.remainingCountdown();
        if (rem > 0 && rem !== prevCountdown && controller.result === null) {
          if (prevCountdown === 0 || rem < prevCountdown) playSound('countdown');
          prevCountdown = rem;
        }
        if (prevLive) {
          prevLive = false;
          prevCountdown = 0;
        }
      }
      if (controller.result !== result) result = controller.result;
      if (controller.me !== me) me = controller.me;
      if (controller.opponent !== opponent) opponent = controller.opponent;

      // Soft-drop row ticks from predicted state (no snapshot-triggered sounds).
      const activeY = controller.state.active?.y ?? null;
      if (
        nextLive &&
        controller.state.softDropping &&
        activeY !== null &&
        lastSoftY !== null &&
        activeY > lastSoftY
      ) {
        playSound('softDrop');
      }
      lastSoftY = activeY;

      // Adaptive soundtrack: versus scene + danger when either board nears the top.
      const selfTop = controller.state.board.slice(4, 8).some((row) => row.some((c) => c !== null));
      const oppTop =
        controller.opponent !== null &&
        controller.opponent.board.slice(0, 4).some((row) => row.includes('G') || /[A-Z]/.test(row));
      setMusicDanger(selfTop || oppTop);
      setMusicLevel(nextLive ? controller.state.level : 1);
      const nextDanger = nextLive && controller.result === null && selfTop;
      if (nextDanger !== danger) danger = nextDanger;

      const localEvents = controller.drainEvents();
      if (localEvents.length > 0) handleEvents(localEvents);

      const nowMs = performance.now();
      const nextCue = cueQueue.current(nowMs);
      if (nextCue !== cue) cue = nextCue;
      if (flash !== null && nowMs - flash.at > 560) flash = null;

      // Incoming garbage warning sound when new rows arrive.
      const incoming = controller.me?.incomingGarbage ?? 0;
      if (incoming > lastIncoming && incoming > 0) playSound('garbage');
      lastIncoming = incoming;

      // Victory/defeat/draw stinger once per finished match.
      if (result !== evaluatedResult) {
        if (result !== null && evaluatedResult === null) {
          const won = result.winnerId === controller.myId;
          playSound(result.winnerId === null ? 'draw' : won ? 'win' : 'lose');
        }
        evaluatedResult = result;
      }

      const boardCtx = boardCanvas?.getContext('2d');
      if (boardCtx) {
        drawBoard(boardCtx, controller.state, { rowOffset: (row) => fx.rowOffset(row, nowMs) });
        fx.draw(boardCtx, nowMs);
      }
      if (bezelEl !== null) {
        const o = fx.shake(nowMs);
        const transform =
          o.x === 0 && o.y === 0 ? '' : `translate(${o.x.toFixed(1)}px, ${o.y.toFixed(1)}px)`;
        if (transform !== lastShake) {
          bezelEl.style.transform = transform;
          lastShake = transform;
        }
      }

      const oppCtx = opponentCanvas?.getContext('2d');
      if (oppCtx && opponent !== null) {
        drawMiniBoard(oppCtx, opponent.board, opponent.activeCells, opponent.activeType);
      }

      // Pre-event board for the next frame (line-clear rows are derived from it).
      snapshot.copyFrom(controller.state.board);

      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);

    const onKeyDown = (e: KeyboardEvent) => {
      if (isAudioDialogOpen()) return; // modal dialog owns the keyboard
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
      controller.onAction = undefined;
      setMusicDanger(false);
    };
  });
</script>

<div class="match" data-testid="mp-match">
  <div class="board-column">
    <div
      class="bezel"
      class:danger
      class:dead={result !== null && !isVictory && !isDraw}
      bind:this={bezelEl}
    >
      <canvas
        bind:this={boardCanvas}
        data-testid="mp-game-board"
        width="600"
        height="1200"
        aria-label="Your board"
      ></canvas>

      {#if flash !== null}
        {#key flash.id}
          <div class="flash flash-{flash.kind}" aria-hidden="true"></div>
        {/key}
      {/if}
      <div class="fx" aria-live="polite" aria-atomic="true">
        {#if cue !== null}
          {#key cue.id}
            <p class="cue tone-{cue.tone}">{cue.text}</p>
          {/key}
        {/if}
      </div>

      {#if result === null && live}
        <div class="banners">
          {#if (me?.incomingGarbage ?? 0) > 0}
            <p class="banner warn" data-testid="mp-garbage-warning">
              INCOMING ×{me?.incomingGarbage}
            </p>
          {/if}
          {#if !opponentConnected}
            <p class="banner opp" data-testid="mp-opp-disconnected">OPPONENT RECONNECTING…</p>
          {/if}
        </div>
      {/if}

      {#if result !== null}
        <div class="overlay" data-testid="mp-result" role="status">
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
            <span>YOU {finalScores.myScore.toLocaleString()} PTS</span>
            <span>OPP {finalScores.oppScore.toLocaleString()} PTS</span>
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
    width: 100%;
    max-width: 780px;
    margin: 18px auto 0;
    align-items: start;
  }

  .board-column {
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  .bezel {
    position: relative;
    width: min(440px, 100%, max(240px, (100dvh - 200px) / 2));
    padding: 8px;
    background: #05060b;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow:
      var(--shadow),
      0 0 70px rgb(79 245 240 / 9%);
  }

  .bezel canvas {
    display: block;
    width: 100%;
    height: auto;
    border: 1px solid #191d31;
    border-radius: var(--radius-sm);
  }

  .rail {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .box {
    background: var(--coal);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    padding: 12px;
  }

  .label {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 10px;
    font-family: var(--font-display);
    font-weight: 400;
    font-size: 13px;
    letter-spacing: 0.08em;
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
    font-size: 12px;
    letter-spacing: 0.08em;
    color: var(--dim);
  }

  .stats-list dd {
    margin: 0;
    font-family: var(--font-display);
    font-size: 15px;
    letter-spacing: 0.04em;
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
    width: auto;
    max-width: 100%;
    height: auto;
    max-height: min(260px, 30dvh);
    margin: 0 auto;
    border: 1px solid #191d31;
    border-radius: var(--radius-sm);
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
    background: rgb(9 11 20 / 86%);
    backdrop-filter: blur(6px);
    border-radius: var(--radius-sm);
    border: 1px solid var(--line);
  }

  .result-title,
  .count-title {
    margin: 0;
    font-family: var(--font-display);
    font-weight: 700;
    letter-spacing: 0.04em;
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
    font-size: 14px;
    line-height: 1.6;
  }

  .result-stats {
    margin: 0;
    display: flex;
    gap: 18px;
    font-size: 13px;
    letter-spacing: 0.04em;
    color: var(--paper);
  }

  .result-actions {
    display: flex;
    gap: 8px;
  }

  .btn {
    background: var(--coal-2);
    color: var(--paper);
    border: 1px solid var(--line);
    padding: 9px 18px;
    font-family: var(--font-display);
    font-size: 13px;
    letter-spacing: 0.04em;
    cursor: pointer;
    border-radius: var(--radius-sm);
    font-weight: 600;
    text-transform: uppercase;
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

  /* ---------- in-board feedback (presentation only) ---------- */

  .fx {
    position: absolute;
    inset: 8px;
    z-index: 1;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding-top: 34%;
    pointer-events: none;
  }

  .cue {
    margin: 0;
    font-family: var(--font-display);
    font-size: clamp(14px, 2.4vw, 20px);
    letter-spacing: 0.04em;
    text-align: center;
    text-shadow: 2px 2px 0 #000;
    animation: cue-pop 1150ms ease-out forwards;
  }

  .tone-yellow {
    color: var(--yellow);
  }
  .tone-cyan {
    color: var(--cyan);
  }
  .tone-magenta {
    color: var(--magenta);
  }
  .tone-paper {
    color: var(--paper);
  }

  @keyframes cue-pop {
    0% {
      opacity: 0;
      transform: translateY(10px) scale(0.92);
    }
    14% {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
    72% {
      opacity: 1;
      transform: translateY(-2px) scale(1);
    }
    100% {
      opacity: 0;
      transform: translateY(-12px) scale(1);
    }
  }

  .flash {
    position: absolute;
    inset: 8px;
    z-index: 1;
    pointer-events: none;
  }

  .flash-line {
    background: rgb(79 245 240 / 16%);
    box-shadow: inset 0 0 0 2px rgb(79 245 240 / 55%);
    animation: flash-fade 380ms ease-out forwards;
  }

  .flash-tetris {
    background: rgb(255 92 240 / 20%);
    box-shadow: inset 0 0 0 2px rgb(255 92 240 / 65%);
    animation: flash-fade 520ms ease-out forwards;
  }

  @keyframes flash-fade {
    from {
      opacity: 1;
    }
    to {
      opacity: 0;
    }
  }

  .banners {
    position: absolute;
    top: 14px;
    left: 8px;
    right: 8px;
    z-index: 2;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    pointer-events: none;
  }

  .banner {
    margin: 0;
    padding: 4px 10px;
    font-family: var(--font-display);
    font-size: 12px;
    letter-spacing: 0.04em;
    border: 2px solid;
    background: var(--ink);
  }

  .banner.warn {
    color: var(--magenta);
    border-color: var(--magenta);
    background-image: conic-gradient(
      rgb(255 92 240 / 14%) 25%,
      transparent 0 50%,
      rgb(255 92 240 / 14%) 0 75%,
      transparent 0
    );
    background-size: 6px 6px;
  }

  .banner.opp {
    color: var(--yellow);
    border-color: var(--yellow);
  }

  @media (prefers-reduced-motion: reduce) {
    .cue {
      animation: none;
      opacity: 1;
    }
    .flash {
      display: none;
    }
  }

  @media (max-width: 900px), (pointer: coarse) {
    .match {
      grid-template-columns: 1fr;
      max-width: none;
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
