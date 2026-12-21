<script lang="ts">
  import { onMount } from 'svelte';

  import { createGame, type GameAction, type GameEvent } from '@tetris/engine';

  import { drawBoard, drawPreview } from './game/render.js';
  import { BoardFx, BoardSnapshot } from './game/fx.js';
  import { GameSession, type Phase } from './game/session.js';
  import { loadScores, saveScore, type ScoreEntry } from './game/storage.js';
  import { FeedbackQueue, cuesFromEvents, type Cue } from './game/feedback.js';
  import {
    getSoundMuted,
    installAudioUnlock,
    playSound,
    setSoundMuted,
    unlockAudio,
  } from './game/sound.js';
  import {
    getMusicEnabled,
    setMusicDanger,
    setMusicEnabled,
    setMusicLevel,
    setMusicScene,
    startMusic,
    stopMusic,
  } from './game/music.js';
  import {
    getAudioSettings,
    setAudioDialogOpen,
    updateAudioSettings,
    type AudioSettings,
  } from './game/audio.js';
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
  let sfxMuted = $state(getSoundMuted());
  let musicOn = $state(getMusicEnabled());
  let audioOpen = $state(false);
  let audioButton = $state<HTMLButtonElement | null>(null);
  let audio = $state<AudioSettings>(getAudioSettings());
  let lastSoftY: number | null = null;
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
  let levelPulse = $state.raw<{ id: number; at: number } | null>(null);
  let scoreBump = $state(0);
  let lastShake = '';
  let lastState: unknown = null;
  // Idle board is drawn empty (no pre-spawned piece peeking behind the overlay).
  const idlePreview = createGame(0);
  idlePreview.active = null;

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
    onAction: (action, info) => handleAction(action, info),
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
    if (next.score - hud.score >= 40) scoreBump += 1; // chunky gains pop; soft-drop ticks don't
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
    cueQueue.clear();
    cue = null;
    flash = null;
    session.start(performance.now());
    lastSoftY = null;
    (event.currentTarget as HTMLButtonElement).blur();
    syncHud();
  }

  /** Accepted local action hook (move/rotate/soft-drop feedback; no engine state touched). */
  function handleAction(action: GameAction, info: { moved: boolean; rotated: boolean }): void {
    if (mode !== 'single') return;
    if ((action === 'moveLeft' || action === 'moveRight') && info.moved) playSound('move');
    else if (action === 'rotateCw' && info.rotated) playSound('rotateCw');
    else if (action === 'rotateCcw' && info.rotated) playSound('rotateCcw');
    else if (action === 'softDropOn') playSound('softDrop');
  }

  /** Presentation-only reactions to engine events (never mutates game state). */
  function handleEvents(events: GameEvent[]): void {
    if (events.length === 0) return;
    const nowMs = performance.now();
    fx.onEvents(events, snapshot.rows, nowMs);
    for (const spec of cuesFromEvents(events)) cueQueue.push(spec, nowMs);
    // Spawns inside a lock/hold batch stay silent to avoid sound clutter.
    const hasImpact = events.some(
      (event) => event.type === 'hardDrop' || event.type === 'lock' || event.type === 'hold',
    );
    for (const event of events) {
      if (event.type === 'lineClear') {
        flash = { id: (flashSeq += 1), kind: event.lines === 4 ? 'tetris' : 'line', at: nowMs };
        if (event.lines === 4) playSound('tetris');
        else playSound('clear', event.lines);
        if (event.comboBonus > 0) playSound('combo', Math.max(1, session.state.comboStreak - 1));
      } else if (event.type === 'levelUp') {
        levelPulse = { id: (flashSeq += 1), at: nowMs };
        playSound('level');
      } else if (event.type === 'hardDrop') {
        playSound('hardDrop');
      } else if (event.type === 'lock') {
        playSound('lock');
      } else if (event.type === 'hold') {
        playSound('hold');
      } else if (event.type === 'spawn' && !hasImpact) {
        playSound('spawn');
      } else if (event.type === 'gameOver') {
        playSound('gameOver');
      }
    }
  }

  function openAudioDialog(): void {
    if (audioOpen) return;
    if (session.phase === 'playing') session.pause();
    syncHud();
    audioOpen = true;
    setAudioDialogOpen(true);
    document.body.style.overflow = 'hidden';
    queueMicrotask(() => document.querySelector<HTMLInputElement>('#audio-dialog input')?.focus());
  }

  function closeAudioDialog(): void {
    if (!audioOpen) return;
    audioOpen = false;
    setAudioDialogOpen(false);
    document.body.style.overflow = '';
    queueMicrotask(() => audioButton?.focus());
  }

  function toggleAudioPanel(event: MouseEvent): void {
    (event.currentTarget as HTMLButtonElement).blur();
    if (audioOpen) closeAudioDialog();
    else openAudioDialog();
  }

  function onDialogKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeAudioDialog();
    }
  }

  function setVolume(key: 'master' | 'music' | 'sfx', value: string): void {
    audio = updateAudioSettings({ [key]: Number(value) / 100 });
  }

  function setAdaptive(checked: boolean): void {
    audio = updateAudioSettings({ adaptive: checked });
  }

  function toggleSfx(event: MouseEvent): void {
    sfxMuted = !sfxMuted;
    setSoundMuted(sfxMuted);
    if (!sfxMuted) {
      // Enabling happens on a user gesture: unlock and confirm audibly.
      unlockAudio();
      playSound('level');
    }
    (event.currentTarget as HTMLButtonElement).blur();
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

  function toggleMusic(event: MouseEvent): void {
    musicOn = !musicOn;
    setMusicEnabled(musicOn);
    if (musicOn) {
      unlockAudio();
      startMusic();
    } else {
      stopMusic();
    }
    (event.currentTarget as HTMLButtonElement).blur();
  }

  onMount(() => {
    let rafId = 0;
    installAudioUnlock();
    const unlockMusic = (): void => {
      if (musicOn) startMusic();
      window.removeEventListener('pointerdown', unlockMusic, true);
      window.removeEventListener('keydown', unlockMusic, true);
    };
    if (musicOn) {
      window.addEventListener('pointerdown', unlockMusic, true);
      window.addEventListener('keydown', unlockMusic, true);
    }

    lastState = session.state;
    const frame = (now: number) => {
      if (session.state !== lastState) {
        // A new run began (button, Space/Enter, or R): clear leftovers and announce it.
        lastState = session.state;
        fx.reset();
        cueQueue.clear();
        cue = null;
        flash = null;
        levelPulse = null;
        newBest = false;
        lastSoftY = null;
        if (session.phase === 'playing') {
          playSound('start');
          cueQueue.push({ text: 'GO!', tone: 'cyan' }, performance.now());
        }
      }
      const tickEvents = session.tick(now);
      const actionEvents = session.drainEvents();
      if (tickEvents.length > 0 || actionEvents.length > 0) {
        handleEvents([...actionEvents, ...tickEvents]);
      }
      syncHud();
      const state = session.state;

      // Soft-drop row ticks (keyboard or touch) from the predicted state.
      const activeY = state.active?.y ?? null;
      if (
        phase === 'playing' &&
        state.softDropping &&
        activeY !== null &&
        lastSoftY !== null &&
        activeY > lastSoftY
      ) {
        playSound('softDrop');
      }
      lastSoftY = activeY;

      // Solo scene + high-danger layer for adaptive music.
      if (mode === 'single') {
        const playing = phase === 'playing';
        setMusicScene(playing ? 'solo' : 'menu');
        let height = 0;
        if (playing) {
          for (let y = 0; y < 20; y += 1) {
            if (state.board[y + 4]?.some((cell) => cell !== null)) {
              height = 20 - y;
              break;
            }
          }
        }
        setMusicDanger(height >= 15);
        setMusicLevel(playing ? state.level : 1);
        const nextDanger = playing && height >= 15;
        if (nextDanger !== danger) danger = nextDanger;
      }

      const nowMs = performance.now();
      const nextCue = cueQueue.current(nowMs);
      if (nextCue !== cue) cue = nextCue;
      if (flash !== null && nowMs - flash.at > 560) flash = null;
      if (levelPulse !== null && nowMs - levelPulse.at > 900) levelPulse = null;

      const boardCtx = boardCanvas?.getContext('2d');
      if (boardCtx) {
        drawBoard(boardCtx, phase === 'idle' ? idlePreview : state, {
          rowOffset: (row) => fx.rowOffset(row, nowMs),
        });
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

      // Pre-event board for the next frame (line-clear rows are derived from it).
      snapshot.copyFrom(state.board);
      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);

    const onKeyDown = (e: KeyboardEvent) => {
      if (mode !== 'single' || audioOpen) return;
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
      window.removeEventListener('pointerdown', unlockMusic, true);
      window.removeEventListener('keydown', unlockMusic, true);
      stopMusic();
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
          {#key scoreBump}
            <dd data-testid="score" class:bump={scoreBump > 0}>{padScore(hud.score)}</dd>
          {/key}
        </div>
      {/if}
      <div class="readout-cell best">
        <dt>BEST</dt>
        <dd>{padScore(scores[0]?.score ?? 0)}</dd>
      </div>
    </dl>

    <div class="marquee-actions">
      <button
        type="button"
        class="sfx-btn"
        bind:this={audioButton}
        aria-haspopup="dialog"
        aria-expanded={audioOpen}
        data-testid="audio-settings-toggle"
        onclick={toggleAudioPanel}
      >
        AUDIO
      </button>
      <button
        type="button"
        class="sfx-btn"
        aria-pressed={musicOn}
        title={musicOn
          ? 'Background music is on — activate to turn off'
          : 'Background music is off — activate to turn on'}
        data-testid="music-toggle"
        onclick={toggleMusic}
      >
        {musicOn ? 'MUSIC ON' : 'MUSIC OFF'}
      </button>
      <button
        type="button"
        class="sfx-btn"
        aria-pressed={!sfxMuted}
        title={sfxMuted
          ? 'Sound effects are off — activate to unmute'
          : 'Sound effects are on — activate to mute'}
        data-testid="sfx-toggle"
        onclick={toggleSfx}
      >
        {sfxMuted ? 'SFX OFF' : 'SFX ON'}
      </button>
      <nav class="mode-tabs" aria-label="Game mode">
        <button
          class="tab"
          class:active={mode === 'single'}
          aria-pressed={mode === 'single'}
          onclick={() => switchMode('single')}
          data-testid="mode-single"
        >
          SOLO
        </button>
        <button
          class="tab"
          class:active={mode === 'multi'}
          aria-pressed={mode === 'multi'}
          onclick={() => switchMode('multi')}
          data-testid="mode-multi"
        >
          2P VERSUS
        </button>
      </nav>
    </div>
  </header>

  {#if audioOpen}
    <div
      class="audio-backdrop"
      data-testid="audio-backdrop"
      role="presentation"
      onclick={(e) => {
        if (e.target === e.currentTarget) closeAudioDialog();
      }}
    >
      <div
        class="audio-dialog"
        id="audio-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="audio-dialog-title"
        data-testid="audio-panel"
        tabindex="-1"
        onkeydown={onDialogKeydown}
      >
        <header class="audio-head">
          <h2 id="audio-dialog-title">AUDIO SETTINGS</h2>
          <button
            type="button"
            class="sfx-btn"
            data-testid="audio-close"
            aria-label="Close audio settings"
            onclick={() => closeAudioDialog()}
          >
            CLOSE ✕
          </button>
        </header>

        <div class="audio-row">
          <span class="audio-label">MASTER</span>
          <input
            type="range"
            min="0"
            max="100"
            aria-label="Master volume"
            value={Math.round(audio.master * 100)}
            oninput={(e) => setVolume('master', e.currentTarget.value)}
            data-testid="volume-master"
          />
          <span class="audio-val">{Math.round(audio.master * 100)}</span>
        </div>
        <div class="audio-row">
          <span class="audio-label">MUSIC</span>
          <input
            type="range"
            min="0"
            max="100"
            aria-label="Music volume"
            value={Math.round(audio.music * 100)}
            oninput={(e) => setVolume('music', e.currentTarget.value)}
            data-testid="volume-music"
          />
          <span class="audio-val">{Math.round(audio.music * 100)}</span>
        </div>
        <div class="audio-row">
          <span class="audio-label">SFX</span>
          <input
            type="range"
            min="0"
            max="100"
            aria-label="Sound effect volume"
            value={Math.round(audio.sfx * 100)}
            oninput={(e) => setVolume('sfx', e.currentTarget.value)}
            data-testid="volume-sfx"
          />
          <span class="audio-val">{Math.round(audio.sfx * 100)}</span>
        </div>

        <label class="audio-check">
          <input
            type="checkbox"
            checked={audio.adaptive}
            onchange={(e) => setAdaptive(e.currentTarget.checked)}
            data-testid="adaptive-toggle"
          />
          <span>
            ADAPTIVE MUSIC
            <span class="audio-desc">
              Menu / lobby / gameplay / high-danger layers crossfade with the action.
            </span>
          </span>
        </label>
        <p class="audio-note">
          Changes apply live and are saved for this browser. The marquee MUSIC / SFX buttons are
          quick mutes.
        </p>
      </div>
    </div>
  {/if}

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
        <div class="bezel" class:danger class:dead={phase === 'gameover'} bind:this={bezelEl}>
          <canvas
            bind:this={boardCanvas}
            data-testid="game-board"
            width="600"
            height="1200"
            aria-label="Tetris board"
          ></canvas>

          {#if flash !== null}
            {#key flash.id}
              <div class="flash flash-{flash.kind}" aria-hidden="true"></div>
            {/key}
          {/if}
          {#if levelPulse !== null}
            {#key levelPulse.id}
              <div class="level-ring" aria-hidden="true"></div>
            {/key}
          {/if}
          <div class="fx" aria-live="polite" aria-atomic="true">
            {#if cue !== null}
              {#key cue.id}
                <p class="cue tone-{cue.tone}">{cue.text}</p>
              {/key}
            {/if}
          </div>

          {#if phase === 'idle'}
            <div class="overlay" data-testid="overlay" role="status">
              <h2 class="overlay-title">READY?</h2>
              <p class="overlay-copy">Clear lines. Chase the high score.</p>
              <button class="btn primary pulse" onclick={startGame}>Play</button>
              <p class="overlay-copy keys-only blink">PRESS SPACE TO START</p>
              <p class="overlay-copy keys-only" data-testid="kbd-hint">
                ← → move · ↑/X rotate · Z ccw · ↓ soft · Space drop · C hold · P pause
              </p>
              <p class="overlay-copy touch-only" data-testid="touch-hint">
                Use the touch deck under the board to move, rotate and drop.
              </p>
              {#if scores.length > 0}
                {@render ScoreList(scores)}
              {/if}
            </div>
          {:else if phase === 'paused'}
            <div class="overlay" data-testid="overlay" role="status">
              <h2 class="overlay-title">PAUSED</h2>
              <button class="btn primary" onclick={togglePause}>Resume</button>
              <button class="btn" onclick={startGame}>Restart</button>
              <p class="overlay-copy keys-only">P or Enter to resume</p>
            </div>
          {:else if phase === 'gameover'}
            <div class="overlay delayed" data-testid="overlay" role="status">
              <h2 class="overlay-title over">GAME OVER</h2>
              {#if newBest}<p class="new-best">★ NEW HIGH SCORE</p>{/if}
              <p class="overlay-copy">
                Score <strong class="final" data-testid="final-score">
                  {hud.score.toLocaleString()}
                </strong>
              </p>
              <p class="run-summary">
                {hud.lines} LINES · LEVEL {hud.level} · {formatTime(hud.elapsedMs)}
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

  .marquee-actions {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    justify-content: center;
  }

  .sfx-btn {
    background: transparent;
    color: var(--dim);
    border: 2px solid var(--line);
    padding: 7px 9px;
    font-family: var(--font-display);
    font-size: 9px;
    letter-spacing: 0.12em;
    cursor: pointer;
  }

  .sfx-btn:hover {
    color: var(--paper);
    border-color: var(--magenta);
  }

  .sfx-btn[aria-pressed='true'] {
    color: var(--cyan);
    border-color: var(--cyan);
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

  .run-summary {
    margin: 0;
    font-size: 10px;
    letter-spacing: 0.18em;
    color: var(--dim);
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
    letter-spacing: 0.1em;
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

  .level-ring {
    position: absolute;
    inset: 8px;
    z-index: 1;
    pointer-events: none;
    border: 3px solid var(--cyan);
    box-shadow:
      inset 0 0 26px rgb(79 245 240 / 55%),
      0 0 26px rgb(79 245 240 / 55%);
    animation: ring-out 850ms ease-out forwards;
  }

  @keyframes ring-out {
    from {
      opacity: 1;
      transform: scale(1);
    }
    to {
      opacity: 0;
      transform: scale(1.06);
    }
  }

  .readout-cell dd.bump {
    animation: score-bump 260ms ease-out;
  }

  @keyframes score-bump {
    0% {
      transform: scale(1);
      color: var(--paper);
    }
    35% {
      transform: scale(1.14);
      color: var(--yellow);
    }
    100% {
      transform: scale(1);
    }
  }

  .overlay.delayed {
    animation: overlay-in 420ms ease-out 520ms both;
  }

  @keyframes overlay-in {
    from {
      opacity: 0;
      transform: scale(0.96);
    }
    to {
      opacity: 1;
      transform: scale(1);
    }
  }

  .blink {
    color: var(--paper);
    letter-spacing: 0.2em;
    animation: blink 1.1s steps(2, jump-none) infinite;
  }

  @keyframes blink {
    0% {
      opacity: 1;
    }
    100% {
      opacity: 0.25;
    }
  }

  .btn.pulse {
    animation: btn-pulse 1.4s ease-in-out infinite;
  }

  @keyframes btn-pulse {
    0%,
    100% {
      box-shadow:
        0 3px 0 #000,
        0 0 0 rgb(79 245 240 / 0%);
    }
    50% {
      box-shadow:
        0 3px 0 #000,
        0 0 22px rgb(79 245 240 / 55%);
    }
  }

  .touch-only {
    display: none;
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

    /* Compact HOLD preview so mobile panels stay short and glanceable. */
    .rail .box canvas.preview:not(.next) {
      height: 110px;
      width: auto;
      max-width: 100%;
      margin: 0 auto;
    }
  }

  @media (pointer: coarse), (hover: none) {
    .keys-only {
      display: none;
    }

    .touch-only {
      display: initial;
    }
  }

  .audio-backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    padding: 16px;
    background: rgb(3 3 8 / 72%);
    backdrop-filter: blur(2px);
  }

  .audio-dialog {
    width: min(480px, 94vw);
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 18px;
    background: var(--coal);
    border: 3px solid #000;
    box-shadow:
      inset 0 0 0 2px var(--line),
      0 8px 0 #000,
      0 0 60px rgb(0 229 255 / 14%);
    font-size: 11px;
    letter-spacing: 0.12em;
    color: var(--dim);
  }

  .audio-dialog:focus {
    outline: none;
  }

  .audio-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    border-bottom: 1px solid var(--line);
    padding-bottom: 10px;
  }

  .audio-head h2 {
    margin: 0;
    font-family: var(--font-display);
    font-weight: 400;
    font-size: 14px;
    letter-spacing: 0.2em;
    color: var(--cyan);
  }

  .audio-row {
    display: grid;
    grid-template-columns: 64px minmax(0, 1fr) 34px;
    align-items: center;
    gap: 10px;
  }

  .audio-label {
    color: var(--paper);
    font-size: 10px;
    letter-spacing: 0.16em;
  }

  .audio-row input[type='range'] {
    width: 100%;
    accent-color: var(--cyan);
  }

  .audio-val {
    text-align: right;
    color: var(--cyan);
    font-variant-numeric: tabular-nums;
  }

  .audio-check {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    color: var(--paper);
    cursor: pointer;
  }

  .audio-check input[type='checkbox'] {
    accent-color: var(--cyan);
    width: 16px;
    height: 16px;
    margin-top: 1px;
  }

  .audio-desc {
    display: block;
    margin-top: 4px;
    color: var(--dim);
    font-size: 9px;
    line-height: 1.5;
    letter-spacing: 0.08em;
  }

  .audio-note {
    margin: 0;
    color: var(--dim);
    font-size: 9px;
    line-height: 1.5;
    letter-spacing: 0.08em;
    border-top: 1px solid var(--line);
    padding-top: 10px;
  }
</style>
