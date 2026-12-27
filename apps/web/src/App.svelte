<script lang="ts">
  import { onMount } from 'svelte';

  import { createGame, type GameAction, type GameEvent } from '@tetris/engine';

  import { drawBoard, drawPreview } from './game/render.js';
  import { BoardFx, BoardSnapshot } from './game/fx.js';
  import { GameSession, type Phase } from './game/session.js';
  import { loadScores, saveScore, type ScoreEntry } from './game/storage.js';
  import {
    compareToBest,
    formatClock,
    goalStatus,
    liveTarget,
    VARIANTS,
    type RunVariant,
  } from './game/variants.js';
  import Backdrop from './components/Backdrop.svelte';
  import GoalBar from './components/GoalBar.svelte';
  import HandlingDialog from './components/HandlingDialog.svelte';
  import { loadHandling, saveHandling, type Handling } from './game/handling.js';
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
  import ServerWakeLoader from './components/ServerWakeLoader.svelte';
  import { SERVER_URL, waitForServer } from './mp/wake.js';

  const roomParam = new URLSearchParams(window.location.search).get('room')?.toUpperCase() ?? '';
  let mode = $state<'single' | 'multi'>(roomParam.length === 6 ? 'multi' : 'single');

  function switchMode(next: 'single' | 'multi'): void {
    if (mode === next) return;
    if (mode === 'single' && session.phase === 'playing') session.pause();
    mode = next;
    // The server may have dozed off again while the player was in solo.
    if (next === 'multi' && (serverStatus === 'ready' || serverStatus === 'failed')) wakeServer();
    syncHud();
  }

  // Cold start: only relevant when the server is hosted apart from this page.
  type ServerStatus = 'checking' | 'waking' | 'ready' | 'failed';
  let serverStatus = $state<ServerStatus>(SERVER_URL === '' ? 'ready' : 'checking');
  let wakeStartedAt = $state(0);
  let wakeDismissed = $state(false);
  let wakeAbort: AbortController | null = null;
  const showWake = $derived(
    (serverStatus === 'waking' || serverStatus === 'failed') &&
      (mode === 'multi' || !wakeDismissed),
  );

  function wakeServer(): void {
    if (SERVER_URL === '') return;
    wakeAbort?.abort();
    const abort = new AbortController();
    wakeAbort = abort;
    serverStatus = 'checking';
    wakeStartedAt = Date.now();
    // An awake server replies quickly; don't flash the loader for it.
    const slow = setTimeout(() => {
      if (abort.signal.aborted) return;
      serverStatus = 'waking';
      if (!wakeDismissed) session.autoPause();
    }, 800);
    void waitForServer(SERVER_URL, { signal: abort.signal }).then((result) => {
      clearTimeout(slow);
      if (result !== 'aborted') serverStatus = result === 'ready' ? 'ready' : 'failed';
    });
  }

  function playSoloWhileWaking(): void {
    wakeDismissed = true;
    switchMode('single');
  }

  interface Hud {
    score: number;
    lines: number;
    level: number;
    pieces: number;
    elapsedMs: number;
    combo: number;
    backToBack: boolean;
  }

  let phase = $state<Phase>('idle');
  let hud = $state<Hud>({
    score: 0,
    lines: 0,
    level: 1,
    pieces: 0,
    elapsedMs: 0,
    combo: 0,
    backToBack: false,
  });
  let variant = $state<RunVariant>('marathon');
  let outcome = $state<GameSession['outcome']>(null);
  /** The well takes on a new colour each level. */
  const LEVEL_TINTS = ['#4ff5f0', '#4be04b', '#ffd93d', '#ff9733', '#ff5cf0', '#5b8cff'];
  let scores = $state<ScoreEntry[]>(loadScores());
  let newBest = $state(false);
  /** The best as it stood when this run began, so the chase has a fixed target. */
  let runBest = $state.raw<ScoreEntry | undefined>(loadScores()[0]);
  let passedBest = false;
  let comparison = $state('');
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
      if (session.outcome !== 'topout') playSound('level'); // topping out has its own sound
      // A sprint or ultra only ranks when it was played to the end.
      const ranked =
        session.variant === 'marathon' ||
        session.outcome === (session.variant === 'sprint' ? 'goal' : 'timeup');
      comparison = compareToBest(
        session.variant,
        { score: state.score, lines: state.lines, elapsedMs: session.elapsedMs, finished: ranked },
        loadScores(undefined, session.variant)[0],
      );
      if (!ranked) return;
      const result = saveScore(
        {
          score: state.score,
          lines: state.lines,
          level: state.level,
          date: new Date().toISOString(),
          ...(session.variant === 'sprint' ? { timeMs: session.elapsedMs } : {}),
        },
        undefined,
        session.variant,
      );
      scores = result.scores;
      newBest = result.isBest && (session.variant === 'sprint' || state.score > 0);
    },
    onAction: (action, info) => handleAction(action, info),
  });

  function selectVariant(next: RunVariant): void {
    session.select(next);
    variant = session.variant;
    scores = loadScores(undefined, variant);
    syncHud();
  }

  function quitRun(event: MouseEvent): void {
    session.quit();
    newBest = false;
    (event.currentTarget as HTMLButtonElement).blur();
    syncHud();
  }

  /** Let Enter/Space press the focused menu button instead of starting a run. */
  function keepKey(event: KeyboardEvent): void {
    if (event.code === 'Enter' || event.code === 'Space') event.stopPropagation();
  }

  /** Enter/Space select another run type, and start the run on the selected one. */
  function variantKey(event: KeyboardEvent, id: RunVariant): void {
    if (id !== variant) keepKey(event);
  }

  /**
   * Arrow keys in a menu: change the run type on the start screen, or move
   * between the buttons when paused or finished. A held key is ignored, so one
   * still down from play does not move the choice.
   */
  function menuKey(event: KeyboardEvent): boolean {
    const back = event.code === 'ArrowUp' || event.code === 'ArrowLeft';
    const forward = event.code === 'ArrowDown' || event.code === 'ArrowRight';
    if ((!back && !forward) || session.phase === 'playing') return false;
    event.preventDefault();
    if (event.repeat) return true;

    const step = back ? -1 : 1;
    const wrap = (index: number, length: number): number => (index + step + length) % length;
    if (session.phase === 'idle') {
      const index = VARIANTS.findIndex((option) => option.id === session.variant);
      const next = VARIANTS[wrap(index, VARIANTS.length)]!.id;
      selectVariant(next);
      bezelEl?.querySelector<HTMLButtonElement>(`[data-testid="variant-${next}"]`)?.focus();
    } else {
      const buttons = [...(bezelEl?.querySelectorAll<HTMLButtonElement>('.overlay button') ?? [])];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      // With nothing chosen yet, the first press lands on the main action.
      buttons[index === -1 ? 0 : wrap(index, buttons.length)]?.focus();
    }
    return true;
  }

  let handling = $state.raw(loadHandling());
  let handlingOpen = $state(false);

  function openHandling(event: MouseEvent): void {
    (event.currentTarget as HTMLButtonElement).blur();
    if (session.phase === 'playing') session.pause();
    syncHud();
    handlingOpen = true;
    setAudioDialogOpen(true); // the shared "a dialog owns the keyboard" flag
  }

  function closeHandling(): void {
    handlingOpen = false;
    setAudioDialogOpen(false);
  }

  function changeHandling(next: Handling): void {
    handling = next;
    saveHandling(next);
    session.setHandling(next);
  }

  function syncHud(): void {
    phase = session.phase;
    outcome = session.outcome;
    const s = session.state;
    const next: Hud = {
      score: s.score,
      lines: s.lines,
      level: s.level,
      pieces: s.piecesPlaced,
      elapsedMs: session.elapsedMs,
      combo: s.comboStreak,
      backToBack: s.backToBack,
    };
    if (next.score - hud.score >= 40) scoreBump += 1; // chunky gains pop; soft-drop ticks don't
    if (
      next.score !== hud.score ||
      next.lines !== hud.lines ||
      next.level !== hud.level ||
      next.pieces !== hud.pieces ||
      next.elapsedMs !== hud.elapsedMs ||
      next.combo !== hud.combo ||
      next.backToBack !== hud.backToBack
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
    const boardEmpty = session.state.board.every((row) => row.every((cell) => cell === null));
    for (const spec of cuesFromEvents(events, { boardEmpty })) cueQueue.push(spec, nowMs);
    // Spawns inside a lock/hold batch stay silent to avoid sound clutter.
    const hasImpact = events.some(
      (event) => event.type === 'hardDrop' || event.type === 'lock' || event.type === 'hold',
    );
    for (const event of events) {
      if (event.type === 'lineClear') {
        const big = event.lines === 4 || event.spin !== undefined;
        flash = { id: (flashSeq += 1), kind: big ? 'tetris' : 'line', at: nowMs };
        if (big) playSound('tetris');
        else playSound('clear', event.lines);
        if (event.comboBonus > 0) playSound('combo', Math.max(1, session.state.comboStreak - 1));
      } else if (event.type === 'tSpin') {
        playSound('combo', 1);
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
    wakeServer();
    session.setHandling(handling);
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
        runBest = scores[0];
        passedBest = false;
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
      if (
        !passedBest &&
        session.variant !== 'sprint' &&
        runBest !== undefined &&
        runBest.score > 0 &&
        state.score > runBest.score
      ) {
        passedBest = true;
        cueQueue.clear(); // only the head of the queue shows
        cueQueue.push({ text: 'NEW BEST!', tone: 'yellow' }, performance.now());
        playSound('level');
      }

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
      if (mode !== 'single' || audioOpen || handlingOpen || showWake) return;
      if (menuKey(e)) return;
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
      wakeAbort?.abort();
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

{#if showWake}
  <ServerWakeLoader
    failed={serverStatus === 'failed'}
    startedAt={wakeStartedAt}
    onRetry={wakeServer}
    onPlaySolo={playSoloWhileWaking}
  />
{/if}

<Backdrop tint={LEVEL_TINTS[(hud.level - 1) % LEVEL_TINTS.length]!} />

<main class="cabinet" data-phase={phase} inert={showWake}>
  <header class="marquee">
    <div class="brand">
      <h1 class="wordmark">TETRIS</h1>
      <p class="build">BLOCK SYSTEM</p>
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
        <dd>
          {#if variant === 'sprint'}
            {scores[0]?.timeMs === undefined ? '--:--.--' : formatClock(scores[0].timeMs, true)}
          {:else}
            {padScore(scores[0]?.score ?? 0)}
          {/if}
        </dd>
      </div>
    </dl>

    <div class="marquee-actions">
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

      <div class="tools" role="group" aria-label="Sound and controls">
        <button
          type="button"
          class="icon-btn"
          aria-pressed={musicOn}
          title={musicOn ? 'Music on' : 'Music off'}
          data-testid="music-toggle"
          onclick={toggleMusic}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 18V5l11-2v13" />
            <circle cx="6" cy="18" r="3" />
            <circle cx="17" cy="16" r="3" />
            {#if !musicOn}<path d="M3 3l18 18" />{/if}
          </svg>
          <span class="sr-only">{musicOn ? 'MUSIC ON' : 'MUSIC OFF'}</span>
        </button>
        <button
          type="button"
          class="icon-btn"
          aria-pressed={!sfxMuted}
          title={sfxMuted ? 'Sound effects off' : 'Sound effects on'}
          data-testid="sfx-toggle"
          onclick={toggleSfx}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M11 5 6 9H3v6h3l5 4z" />
            {#if sfxMuted}
              <path d="m16 9 6 6m0-6-6 6" />
            {:else}
              <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
            {/if}
          </svg>
          <span class="sr-only">{sfxMuted ? 'SFX OFF' : 'SFX ON'}</span>
        </button>
        <button
          type="button"
          class="icon-btn"
          bind:this={audioButton}
          aria-haspopup="dialog"
          aria-expanded={audioOpen}
          title="Audio settings"
          data-testid="audio-settings-toggle"
          onclick={toggleAudioPanel}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 6h9m4 0h3M4 12h3m4 0h9M4 18h11m4 0h1" />
            <circle cx="15" cy="6" r="2" />
            <circle cx="9" cy="12" r="2" />
            <circle cx="17" cy="18" r="2" />
          </svg>
          <span class="sr-only">AUDIO SETTINGS</span>
        </button>
        <button
          type="button"
          class="icon-btn"
          aria-haspopup="dialog"
          title="Controls"
          data-testid="handling-toggle"
          onclick={openHandling}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="2" y="6" width="20" height="12" rx="2" />
            <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8" />
          </svg>
          <span class="sr-only">CONTROLS</span>
        </button>
      </div>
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
          Changes apply live and are saved for this browser. The music and speaker buttons in the
          header are quick mutes.
        </p>
      </div>
    </div>
  {/if}

  {#if handlingOpen}
    <HandlingDialog {handling} onChange={changeHandling} onClose={closeHandling} />
  {/if}

  {#if mode === 'multi'}
    {#if serverStatus === 'ready'}
      <MultiplayerLobby initialCode={roomParam} />
    {/if}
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
        <GoalBar
          goal={goalStatus(variant, hud)}
          combo={hud.combo}
          backToBack={hud.backToBack}
          target={phase === 'gameover' ? null : liveTarget(variant, hud.score, runBest)}
        />
        <div
          class="bezel"
          class:danger
          class:dead={phase === 'gameover' && outcome === 'topout'}
          style:--tint={LEVEL_TINTS[(hud.level - 1) % LEVEL_TINTS.length]}
          bind:this={bezelEl}
        >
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
              <div class="variants" role="group" aria-label="Run type">
                {#each VARIANTS as option (option.id)}
                  <button
                    type="button"
                    class="btn variant"
                    class:active={variant === option.id}
                    aria-pressed={variant === option.id}
                    data-testid="variant-{option.id}"
                    onclick={() => selectVariant(option.id)}
                    onkeydown={(event) => variantKey(event, option.id)}
                  >
                    <span class="variant-name">{option.name}</span>
                    <span class="variant-detail">{option.detail}</span>
                  </button>
                {/each}
              </div>
              <button class="btn primary pulse play" onclick={startGame} onkeydown={keepKey}>
                Play
              </button>
              <button type="button" class="overlay-copy press keys-only blink" onclick={startGame}>
                PRESS SPACE TO START
              </button>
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
              <button class="btn primary" onclick={togglePause} onkeydown={keepKey}>Resume</button>
              <button class="btn" onclick={startGame} onkeydown={keepKey}>Restart</button>
              <button class="btn" onclick={quitRun} onkeydown={keepKey}>Main menu</button>
              <p class="overlay-copy keys-only">P or Enter to resume</p>
            </div>
          {:else if phase === 'gameover'}
            <div class="overlay delayed" data-testid="overlay" role="status">
              <h2 class="overlay-title" class:over={outcome === 'topout'}>
                {outcome === 'goal' ? 'FINISHED!' : outcome === 'timeup' ? 'TIME UP!' : 'GAME OVER'}
              </h2>
              {#if newBest}
                <p class="new-best">★ NEW {variant === 'sprint' ? 'BEST TIME' : 'HIGH SCORE'}</p>
              {/if}
              {#if variant === 'sprint'}
                <p class="overlay-copy">
                  {#if outcome === 'goal'}
                    Time <strong class="final" data-testid="final-time">
                      {formatClock(hud.elapsedMs, true)}
                    </strong>
                  {:else}
                    Reach 40 lines to set a time.
                  {/if}
                </p>
              {/if}
              <p class="overlay-copy">
                Score <strong class="final" data-testid="final-score">
                  {hud.score.toLocaleString()}
                </strong>
              </p>
              <p class="overlay-copy" data-testid="comparison">{comparison}</p>
              <p class="run-summary">
                {hud.lines} LINES · LEVEL {hud.level} · {formatClock(hud.elapsedMs)}
              </p>
              <button class="btn primary" onclick={startGame} onkeydown={keepKey}>
                Play again
              </button>
              <button class="btn" onclick={quitRun} onkeydown={keepKey}>Change mode</button>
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
              <dd data-testid="time">{formatClock(hud.elapsedMs)}</dd>
            </div>
            <div>
              <dt title="Pieces per second">PPS</dt>
              <dd>
                {hud.elapsedMs > 0 ? ((hud.pieces * 1000) / hud.elapsedMs).toFixed(2) : '0.00'}
              </dd>
            </div>
          </dl>
        </section>

        {#if phase === 'playing'}
          <section class="box box-actions">
            <button class="btn" onclick={togglePause}>PAUSE</button>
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
        <strong>
          {entry.timeMs === undefined
            ? entry.score.toLocaleString()
            : formatClock(entry.timeMs, true)}
        </strong>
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
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
  }

  .wordmark {
    margin: 0;
    font-family: var(--font-display);
    font-weight: 700;
    font-size: clamp(22px, 3.2vw, 34px);
    letter-spacing: 0.08em;
    line-height: 1;
    color: var(--paper);
  }

  .build {
    margin: 6px 0 0;
    font-size: 12px;
    letter-spacing: 0.08em;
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
    font-size: 12px;
    letter-spacing: 0.08em;
    color: var(--dim);
  }

  .readout-cell dd {
    margin: 0;
    font-family: var(--font-display);
    font-size: clamp(18px, 2.4vw, 26px);
    letter-spacing: 0.04em;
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
    border-radius: var(--radius-sm);
    font-weight: 600;
    background: transparent;
    color: var(--dim);
    border: 1px solid var(--line);
    padding: 8px 12px;
    font-family: var(--font-display);
    font-size: 12px;
    letter-spacing: 0.04em;
    cursor: pointer;
  }

  .sfx-btn:hover {
    color: var(--paper);
    border-color: var(--magenta);
  }

  .mode-tabs,
  .tools {
    display: flex;
    gap: 3px;
    padding: 3px;
    background: var(--ink);
    border: 1px solid var(--line);
    border-radius: 12px;
  }

  .icon-btn {
    display: grid;
    place-items: center;
    width: 36px;
    height: 34px;
    padding: 0;
    background: transparent;
    color: var(--dim);
    border: 0;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .icon-btn svg {
    width: 19px;
    height: 19px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .icon-btn:hover {
    color: var(--paper);
    background: var(--coal-2);
  }

  .icon-btn[aria-pressed='true'] {
    color: var(--cyan);
  }

  .tab {
    background: transparent;
    color: var(--dim);
    border: 0;
    height: 34px;
    padding: 0 14px;
    font-family: var(--font-display);
    font-size: 13px;
    letter-spacing: 0.04em;
    cursor: pointer;
    border-radius: var(--radius-sm);
    font-weight: 600;
    text-transform: uppercase;
  }

  .tab:hover {
    color: var(--paper);
    background: var(--coal-2);
  }

  .tab.active {
    background: var(--cyan);
    color: var(--ink);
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
    font-size: 13px;
    letter-spacing: 0.04em;
    color: var(--dim);
  }

  kbd {
    font-family: var(--font-body);
    font-size: 12px;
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

  .box-actions {
    display: flex;
    gap: 8px;
  }

  .box-actions .btn {
    flex: 1;
  }

  /* ---------- the screen ---------- */

  .board-column {
    /* Sized from the window height so the whole cabinet fits without scrolling. */
    --well-width: min(450px, 100%, max(240px, (100dvh - 220px) / 2));
    display: flex;
    flex-direction: column;
    align-items: center;
    min-width: 0;
  }

  .bezel {
    position: relative;
    width: var(--well-width);
    padding: 8px;
    background: #05060b;
    border-radius: var(--radius);
    border: 2px solid color-mix(in srgb, var(--tint) 55%, var(--line));
    box-shadow:
      var(--shadow),
      0 0 70px color-mix(in srgb, var(--tint) 16%, transparent);
    transition:
      border-color 600ms,
      box-shadow 600ms;
  }

  .bezel canvas {
    display: block;
    width: 100%;
    height: auto;
    border: 1px solid #191d31;
    border-radius: var(--radius-sm);
  }

  .serial {
    margin: 12px 0 0;
    font-size: 12px;
    letter-spacing: 0.16em;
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
    justify-content: safe center;
    overflow-y: auto;
    gap: 12px;
    padding: 20px;
    text-align: center;
    background: rgb(9 11 20 / 86%);
    backdrop-filter: blur(6px);
    border-radius: var(--radius-sm);
    border: 1px solid var(--line);
  }

  .variants {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: min(240px, 100%);
    flex-shrink: 0;
  }

  .btn.variant {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 12px;
    font-size: 14px;
    color: var(--dim);
    text-align: left;
  }

  .btn.variant.active {
    border-color: var(--yellow);
    background: rgb(255 212 92 / 12%);
    color: var(--yellow);
    box-shadow: inset 3px 0 0 var(--yellow);
  }

  .variant-detail {
    font-family: var(--font-body);
    font-size: 12px;
    font-weight: 400;
    text-transform: none;
    color: var(--dim);
  }

  .btn.variant.active .variant-detail {
    color: var(--paper);
  }

  .btn.play {
    width: min(240px, 100%);
    flex-shrink: 0;
  }

  .overlay-title {
    margin: 0;
    font-family: var(--font-display);
    font-weight: 700;
    font-size: clamp(20px, 4.5vw, 28px);
    letter-spacing: 0.04em;
    color: var(--cyan);
  }

  .overlay-title.over {
    color: var(--magenta);
  }

  button.press {
    padding: 4px 8px;
    background: transparent;
    border: 0;
    font-family: inherit;
    cursor: pointer;
  }

  .overlay-copy {
    margin: 0;
    color: var(--dim);
    font-size: 14px;
    letter-spacing: 0.04em;
    line-height: 1.6;
  }

  .final {
    color: var(--paper);
    font-family: var(--font-display);
    font-size: 18px;
    letter-spacing: 0.04em;
  }

  .new-best {
    margin: 0;
    padding: 4px 10px;
    font-family: var(--font-display);
    font-size: 12px;
    letter-spacing: 0.08em;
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
    font-size: 12px;
    letter-spacing: 0.08em;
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
    letter-spacing: 0.08em;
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
    font-size: 14px;
  }

  .scores li:last-child {
    border-bottom: 0;
  }

  .scores li:first-child strong {
    color: var(--yellow);
  }

  .rank {
    color: var(--dim);
    font-size: 12px;
  }

  .scores .meta {
    margin-left: auto;
    color: var(--dim);
    font-size: 12px;
    letter-spacing: 0.04em;
  }

  /* ---------- small screens: board first, rails beneath ---------- */

  @media (max-width: 900px), (pointer: coarse) {
    /* Compact header, so the board and touch deck share one phone screen. */
    .cabinet {
      padding-top: 8px;
    }

    .marquee {
      justify-content: center;
      text-align: center;
      gap: 8px 22px;
      padding: 8px;
    }

    .build,
    .serial {
      display: none;
    }

    .wordmark {
      font-size: 20px;
    }

    .readout {
      margin: 0;
    }

    .readout-cell {
      align-items: center;
    }

    .readout-cell dd {
      font-size: 18px;
    }

    .marquee-actions {
      gap: 6px;
      width: 100%;
    }

    .tab {
      padding: 0 10px;
      font-size: 12px;
    }

    .stage {
      margin-top: 10px;
    }

    .stage {
      grid-template-columns: 1fr;
    }

    .board-column {
      order: -1;
    }

    .board-column {
      --well-width: min(430px, 92vw, max(200px, (100dvh - 340px) / 2));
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
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    font-size: 13px;
    letter-spacing: 0.04em;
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
    letter-spacing: 0.08em;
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
    font-size: 12px;
    letter-spacing: 0.08em;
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
    font-size: 12px;
    line-height: 1.5;
    letter-spacing: 0.04em;
  }

  .audio-note {
    margin: 0;
    color: var(--dim);
    font-size: 12px;
    line-height: 1.5;
    letter-spacing: 0.04em;
    border-top: 1px solid var(--line);
    padding-top: 10px;
  }
</style>
