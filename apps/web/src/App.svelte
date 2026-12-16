<script lang="ts">
  import { onMount } from 'svelte';

  import { drawBoard, drawPreview } from './game/render.js';
  import { GameSession, type Phase } from './game/session.js';
  import { loadScores, saveScore, type ScoreEntry } from './game/storage.js';
  import TouchControls from './components/TouchControls.svelte';
  import MultiplayerLobby from './mp/MultiplayerLobby.svelte';

  const roomParam = new URLSearchParams(window.location.search).get('room')?.toUpperCase() ?? '';
  let mode = $state<'single' | 'multi'>(roomParam.length === 6 ? 'multi' : 'single');

  function switchMode(next: 'single' | 'multi'): void {
    if (mode === next) return;
    if (mode === 'single' && session.phase === 'playing') session.pause();
    mode = next;
    syncHud();
  }

  interface Hud {
    score: number;
    lines: number;
    level: number;
    pieces: number;
    elapsedMs: number;
  }

  let phase = $state<Phase>('idle');
  let hud = $state<Hud>({ score: 0, lines: 0, level: 1, pieces: 0, elapsedMs: 0 });
  let scores = $state<ScoreEntry[]>(loadScores());
  let newBest = $state(false);

  let boardCanvas = $state<HTMLCanvasElement | null>(null);
  let holdCanvas = $state<HTMLCanvasElement | null>(null);
  let nextCanvas = $state<HTMLCanvasElement | null>(null);

  const session = new GameSession({
    onGameOver: (state) => {
      const result = saveScore({
        score: state.score,
        lines: state.lines,
        level: state.level,
        date: new Date().toISOString(),
      });
      scores = result.scores;
      newBest = result.isBest && state.score > 0;
    },
  });

  function syncHud(): void {
    phase = session.phase;
    const s = session.state;
    const next: Hud = {
      score: s.score,
      lines: s.lines,
      level: s.level,
      pieces: s.piecesPlaced,
      elapsedMs: session.elapsedMs,
    };
    if (
      next.score !== hud.score ||
      next.lines !== hud.lines ||
      next.level !== hud.level ||
      next.pieces !== hud.pieces ||
      next.elapsedMs !== hud.elapsedMs
    ) {
      hud = next;
    }
  }

  function startGame(event: MouseEvent): void {
    newBest = false;
    session.start(performance.now());
    (event.currentTarget as HTMLButtonElement).blur();
    syncHud();
  }

  function touchKeyDown(code: string, now: number): void {
    if (mode !== 'single') return;
    if (session.keyDown(code, now)) syncHud();
  }

  function touchKeyUp(code: string): void {
    if (mode !== 'single') return;
    session.keyUp(code);
  }

  function togglePause(event: MouseEvent): void {
    if (session.phase === 'playing') session.pause();
    else if (session.phase === 'paused') session.resume(performance.now());
    (event.currentTarget as HTMLButtonElement).blur();
    syncHud();
  }

  function formatTime(ms: number): string {
    const total = Math.floor(ms / 1000);
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  function padScore(value: number): string {
    return String(Math.max(0, Math.floor(value))).padStart(6, '0');
  }

  onMount(() => {
    let rafId = 0;

    const frame = (now: number) => {
      session.tick(now);
      syncHud();
      const state = session.state;

      const boardCtx = boardCanvas?.getContext('2d');
      if (boardCtx) drawBoard(boardCtx, state);

      const holdCtx = holdCanvas?.getContext('2d');
      if (holdCtx) {
        holdCtx.clearRect(0, 0, holdCtx.canvas.width, holdCtx.canvas.height);
        drawPreview(
          holdCtx,
          state.hold,
          { x: 0, y: 0, w: holdCtx.canvas.width, h: holdCtx.canvas.height },
          !state.canHold,
        );
      }

      const nextCtx = nextCanvas?.getContext('2d');
      if (nextCtx) {
        nextCtx.clearRect(0, 0, nextCtx.canvas.width, nextCtx.canvas.height);
        const slotH = nextCtx.canvas.height / 5;
        state.next.slice(0, 5).forEach((type, i) => {
          drawPreview(nextCtx, type, { x: 0, y: i * slotH, w: nextCtx.canvas.width, h: slotH });
        });
      }

      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);

    const onKeyDown = (e: KeyboardEvent) => {
      if (mode !== 'single') return;
      if (session.keyDown(e.code, performance.now())) {
        e.preventDefault();
        syncHud();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (mode !== 'single') return;
      session.keyUp(e.code);
    };
    const onBlur = () => {
      session.autoPause();
      syncHud();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onBlur();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  });
</script>

<main class="cabinet" data-phase={phase}>
  <header class="marquee">
    <div class="brand">
      <h1 class="wordmark">TETRIS</h1>
      <p class="build">BLOCK SYSTEM · EST. 1984</p>
    </div>

    <dl class="readout">
      {#if mode === 'single'}
        <div class="readout-cell">
          <dt>SCORE</dt>
          <dd data-testid="score">{padScore(hud.score)}</dd>
        </div>
      {/if}
      <div class="readout-cell best">
        <dt>BEST</dt>
        <dd>{padScore(scores[0]?.score ?? 0)}</dd>
      </div>
    </dl>

    <nav class="mode-tabs" aria-label="Game mode">
      <button
        class="tab"
        class:active={mode === 'single'}
        onclick={() => switchMode('single')}
        data-testid="mode-single"
      >
        SOLO
      </button>
      <button
        class="tab"
        class:active={mode === 'multi'}
        onclick={() => switchMode('multi')}
        data-testid="mode-multi"
      >
        2P VERSUS
      </button>
    </nav>
  </header>

  <div class="stripe" aria-hidden="true"></div>

  {#if mode === 'multi'}
    <MultiplayerLobby initialCode={roomParam} />
  {:else}
    <div class="stage">
      <aside class="rail rail-left">
        <section class="box">
          <h2 class="label">HOLD</h2>
          <canvas
            bind:this={holdCanvas}
            width="240"
            height="150"
            class="preview"
            aria-label="Held piece"
          ></canvas>
        </section>

        <section class="box keys">
          <h2 class="label">KEYS</h2>
          <dl class="keys-list">
            <div>
              <dt><kbd>←</kbd><kbd>→</kbd></dt>
              <dd>move</dd>
            </div>
            <div>
              <dt><kbd>↑</kbd><kbd>X</kbd></dt>
              <dd>rotate</dd>
            </div>
            <div>
              <dt><kbd>Z</kbd></dt>
              <dd>rotate ccw</dd>
            </div>
            <div>
              <dt><kbd>↓</kbd></dt>
              <dd>soft drop</dd>
            </div>
            <div>
              <dt><kbd>Space</kbd></dt>
              <dd>hard drop</dd>
            </div>
            <div>
              <dt><kbd>C</kbd></dt>
              <dd>hold</dd>
            </div>
            <div>
              <dt><kbd>P</kbd><kbd>R</kbd></dt>
              <dd>pause · reset</dd>
            </div>
          </dl>
        </section>
      </aside>

      <div class="board-column">
        <div class="bezel">
          <canvas
            bind:this={boardCanvas}
            data-testid="game-board"
            width="600"
            height="1200"
            aria-label="Tetris board"
          ></canvas>

          {#if phase === 'idle'}
            <div class="overlay" data-testid="overlay">
              <h2 class="overlay-title">READY?</h2>
              <p class="overlay-copy">Clear lines. Chase the high score.</p>
              <button class="btn primary" onclick={startGame}>Play</button>
              {#if scores.length > 0}
                {@render ScoreList(scores)}
              {/if}
            </div>
          {:else if phase === 'paused'}
            <div class="overlay" data-testid="overlay">
              <h2 class="overlay-title">PAUSED</h2>
              <button class="btn primary" onclick={togglePause}>Resume</button>
              <button class="btn" onclick={startGame}>Restart</button>
            </div>
          {:else if phase === 'gameover'}
            <div class="overlay" data-testid="overlay">
              <h2 class="overlay-title over">GAME OVER</h2>
              {#if newBest}<p class="new-best">★ NEW HIGH SCORE</p>{/if}
              <p class="overlay-copy">
                Score <strong class="final" data-testid="final-score">
                  {hud.score.toLocaleString()}
                </strong>
              </p>
              <button class="btn primary" onclick={startGame}>Play again</button>
              {@render ScoreList(scores)}
            </div>
          {/if}
        </div>
        <p class="serial">SRS KICKS · 7-BAG · 500 MS LOCK</p>
        {#if phase === 'playing'}
          <TouchControls onKeyDown={touchKeyDown} onKeyUp={touchKeyUp} />
        {/if}
      </div>

      <aside class="rail rail-right">
        <section class="box">
          <h2 class="label">NEXT</h2>
          <canvas
            bind:this={nextCanvas}
            width="240"
            height="600"
            class="preview next"
            aria-label="Upcoming pieces"
          ></canvas>
        </section>

        <section class="box">
          <h2 class="label">STATS</h2>
          <dl class="stats-list">
            <div>
              <dt>LEVEL</dt>
              <dd data-testid="level">{hud.level}</dd>
            </div>
            <div>
              <dt>LINES</dt>
              <dd data-testid="lines">{hud.lines}</dd>
            </div>
            <div>
              <dt>PIECES</dt>
              <dd>{hud.pieces}</dd>
            </div>
            <div>
              <dt>TIME</dt>
              <dd data-testid="time">{formatTime(hud.elapsedMs)}</dd>
            </div>
          </dl>
        </section>

        {#if phase === 'playing' || phase === 'paused'}
          <section class="box box-actions">
            <button class="btn" onclick={togglePause}>
              {phase === 'playing' ? 'PAUSE' : 'RESUME'}
            </button>
            <button class="btn" onclick={startGame}>RESET</button>
          </section>
        {/if}
      </aside>
    </div>
  {/if}
</main>

{#snippet ScoreList(list: ScoreEntry[])}
  <ol class="scores" data-testid="high-scores">
    {#each list.slice(0, 5) as entry, i (i)}
      <li>
        <span class="rank">{i + 1}.</span>
        <strong>{entry.score.toLocaleString()}</strong>
        <span class="meta">LV {entry.level} · {entry.lines} LN</span>
      </li>
    {/each}
  </ol>
{/snippet}

<style>
  .cabinet {
    max-width: 1240px;
    margin: 0 auto;
    padding: clamp(10px, 2vw, 22px) clamp(10px, 2.5vw, 28px) 28px;
  }

  /* ---------- marquee: the cabinet header, doubling as the live HUD ---------- */

  .marquee {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 18px 28px;
    flex-wrap: wrap;
    padding: 10px 16px;
    background: var(--coal);
    border: 3px solid #000;
    box-shadow:
      inset 0 0 0 2px var(--line),
      0 5px 0 #000;
  }

  .wordmark {
    margin: 0;
    font-family: var(--font-display);
    font-weight: 700;
    font-size: clamp(22px, 3.2vw, 34px);
    letter-spacing: 0.16em;
    line-height: 1;
    color: var(--paper);
    text-shadow:
      2px 0 0 rgb(255 92 240 / 55%),
      -2px 0 0 rgb(79 245 240 / 55%);
  }

  .build {
    margin: 6px 0 0;
    font-size: 10px;
    letter-spacing: 0.28em;
    color: var(--dim);
  }

  .readout {
    display: flex;
    gap: clamp(16px, 4vw, 44px);
    margin: 0 auto;
  }

  .readout-cell {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
  }

  .readout-cell dt {
    font-size: 10px;
    letter-spacing: 0.3em;
    color: var(--dim);
  }

  .readout-cell dd {
    margin: 0;
    font-family: var(--font-display);
    font-size: clamp(18px, 2.4vw, 26px);
    letter-spacing: 0.12em;
    line-height: 1;
    color: var(--cyan);
    font-variant-numeric: tabular-nums;
  }

  .readout-cell.best dd {
    color: var(--yellow);
  }

  .mode-tabs {
    display: flex;
    gap: 8px;
  }

  .tab {
    background: var(--coal-2);
    color: var(--dim);
    border: 2px solid var(--line);
    padding: 7px 14px;
    font-family: var(--font-display);
    font-size: 11px;
    letter-spacing: 0.14em;
    cursor: pointer;
    box-shadow: 0 3px 0 #000;
  }

  .tab:hover {
    color: var(--paper);
    border-color: var(--magenta);
  }

  .tab.active {
    background: var(--cyan);
    border-color: var(--cyan);
    color: var(--ink);
  }

  /* ---------- dithered stripe: the one piece of pure ornament, drawn the CGA way ---------- */

  .stripe {
    height: 10px;
    margin: 6px 0 0;
    border: 2px solid #000;
    border-top: 0;
    background-image: conic-gradient(
      var(--magenta) 25%,
      var(--ink) 0 50%,
      var(--magenta) 0 75%,
      var(--ink) 0
    );
    background-size: 10px 10px;
    opacity: 0.55;
  }

  /* ---------- stage ---------- */

  .stage {
    display: grid;
    grid-template-columns: minmax(190px, 240px) minmax(0, 1fr) minmax(190px, 240px);
    gap: clamp(12px, 1.6vw, 22px);
    align-items: start;
    margin-top: 18px;
  }

  .rail {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .box {
    position: relative;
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

  .preview {
    width: 100%;
    height: auto;
    display: block;
  }

  .preview.next {
    max-height: 320px;
  }

  .keys-list {
    margin: 0;
    display: grid;
    gap: 6px;
  }

  .keys-list div {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .keys-list dt {
    display: flex;
    gap: 3px;
  }

  .keys-list dd {
    margin: 0;
    font-size: 11px;
    letter-spacing: 0.08em;
    color: var(--dim);
  }

  kbd {
    font-family: var(--font-mono);
    font-size: 10px;
    color: var(--cyan);
    background: var(--coal-2);
    border: 1px solid var(--line);
    border-bottom-width: 2px;
    padding: 1px 5px;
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

  .box-actions {
    display: flex;
    gap: 8px;
  }

  .box-actions .btn {
    flex: 1;
  }

  /* ---------- the screen ---------- */

  .board-column {
    display: flex;
    flex-direction: column;
    align-items: center;
    min-width: 0;
  }

  .bezel {
    position: relative;
    width: min(450px, 100%, 40dvh);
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

  .serial {
    margin: 12px 0 0;
    font-size: 10px;
    letter-spacing: 0.26em;
    color: var(--dim);
    text-align: center;
  }

  /* ---------- overlays ---------- */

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

  .overlay-title {
    margin: 0;
    font-family: var(--font-display);
    font-weight: 700;
    font-size: clamp(20px, 4.5vw, 28px);
    letter-spacing: 0.12em;
    color: var(--cyan);
  }

  .overlay-title.over {
    color: var(--magenta);
  }

  .overlay-copy {
    margin: 0;
    color: var(--dim);
    font-size: 12px;
    letter-spacing: 0.04em;
    line-height: 1.6;
  }

  .final {
    color: var(--paper);
    font-family: var(--font-display);
    font-size: 18px;
    letter-spacing: 0.1em;
  }

  .new-best {
    margin: 0;
    padding: 4px 10px;
    font-family: var(--font-display);
    font-size: 10px;
    letter-spacing: 0.18em;
    color: var(--yellow);
    border: 2px solid var(--yellow);
    background-image: conic-gradient(
      rgb(255 217 61 / 16%) 25%,
      transparent 0 50%,
      rgb(255 217 61 / 16%) 0 75%,
      transparent 0
    );
    background-size: 6px 6px;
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

  .btn:hover {
    border-color: var(--cyan);
    color: var(--cyan);
  }

  .btn.primary {
    background: var(--cyan);
    border-color: var(--cyan);
    color: var(--ink);
  }

  .btn.primary:hover {
    background: #9ffcf8;
    color: var(--ink);
  }

  .scores {
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
    width: 100%;
    max-width: 260px;
    font-variant-numeric: tabular-nums;
  }

  .scores li {
    display: flex;
    align-items: baseline;
    gap: 10px;
    padding: 4px 2px;
    border-bottom: 1px dashed var(--line);
    font-size: 12px;
  }

  .scores li:last-child {
    border-bottom: 0;
  }

  .scores li:first-child strong {
    color: var(--yellow);
  }

  .rank {
    color: var(--dim);
    font-size: 10px;
  }

  .scores .meta {
    margin-left: auto;
    color: var(--dim);
    font-size: 10px;
    letter-spacing: 0.06em;
  }

  /* ---------- small screens: board first, rails beneath ---------- */

  @media (max-width: 900px), (pointer: coarse) {
    .marquee {
      justify-content: center;
      text-align: center;
    }

    .readout {
      order: 3;
      width: 100%;
      justify-content: center;
    }

    .readout-cell {
      align-items: center;
    }

    .stage {
      grid-template-columns: 1fr;
    }

    .board-column {
      order: -1;
    }

    .bezel {
      width: min(430px, 92vw, 38dvh);
    }

    .rail {
      flex-direction: row;
      flex-wrap: wrap;
    }

    .rail .box {
      flex: 1 1 150px;
    }

    .keys {
      display: none;
    }

    .preview.next {
      max-height: 170px;
    }
  }
</style>
