<script lang="ts">
  import { onMount, untrack } from 'svelte';

  import { RECONNECT_GRACE_MS, type RoomSnapshot } from '@tetris/protocol';

  import { MultiplayerClient, type StoredSession } from './client.js';
  import { MatchController } from './match.js';
  import MatchView from './MatchView.svelte';
  import { setMusicDanger, setMusicScene } from '../game/music.js';
  import { loadHandling } from '../game/handling.js';

  interface Props {
    /** Room code from a shared link (?room=CODE), pre-fills the join form. */
    initialCode?: string;
  }

  let { initialCode = '' }: Props = $props();

  let room = $state<RoomSnapshot | null>(null);
  let session = $state<StoredSession | null>(null);
  let matchActive = $state(false);
  let rematchVoted = $state(false);
  let errorMessage = $state('');
  // Intentionally a one-time initial value from the shared link (?room=CODE).
  let joinCode = $state(untrack(() => initialCode).toUpperCase());
  let busy = $state(false);
  let copied = $state(false);

  let controller = $state<MatchController | null>(null);

  const client = new MultiplayerClient({
    onRoom: (next) => {
      room = next;
      if (next === null) {
        session = null;
        matchActive = false;
        rematchVoted = false;
        controller = null;
        setMusicScene('menu');
        setMusicDanger(false);
      } else {
        session = client.savedSession;
        if (next.phase === 'lobby') {
          setMusicScene('lobby');
          setMusicDanger(false);
        }
      }
    },
    onMatchStart: (info) => {
      setMusicScene('versus');
      if (controller === null) {
        const myId = client.savedSession?.playerId;
        if (myId === undefined) return;
        controller = new MatchController({
          myId,
          sendInput: (seq, action) => client.sendInput(seq, action),
          handling: loadHandling,
        });
      }
      // A replayed matchStart for the same match (resume/reconnect) must not
      // reset live predictive state; only a genuinely new match re-begins.
      const key = `${info.seed}:${info.startAt}`;
      if (controller.matchKey !== key) controller.begin(info);
      client.sendHandling(loadHandling().softDropFactor);
      rematchVoted = false;
      matchActive = true;
    },
    onMatchSnapshot: (snapshot) => {
      controller?.onSnapshot(snapshot);
    },
    onMatchEnd: (result) => {
      controller?.setResult(result);
      rematchVoted = false;
    },
    onReconnected: () => {
      // Re-send any local inputs the server never confirmed before the drop.
      controller?.resendPending((seq, action) => client.sendInput(seq, action));
    },
  });

  const me = $derived.by(() => {
    const s = session;
    const r = room;
    if (s === null || r === null) return undefined;
    return r.players.find((p) => p.id === s.playerId);
  });
  const opponent = $derived.by(() => {
    const s = session;
    const r = room;
    if (s === null || r === null) return undefined;
    return r.players.find((p) => p.id !== s.playerId);
  });
  const shareLink = $derived(room !== null ? `${window.location.origin}/?room=${room.code}` : '');

  function describeError(code: string, fallback: string): string {
    switch (code) {
      case 'ROOM_NOT_FOUND':
        return 'Room not found — it may have expired or the code is wrong.';
      case 'ROOM_FULL':
        return 'This room is already full (2 players).';
      case 'ROOM_STARTED':
        return 'That match already started. Ask the host for a new room.';
      case 'INVALID_SESSION':
        return 'Session expired. Please join the room again.';
      case 'NOT_IN_ROOM':
        return 'You are not in that room.';
      case 'BAD_REQUEST':
        return 'Enter a valid 6-character room code.';
      default:
        return fallback;
    }
  }

  async function withBusy(fn: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    errorMessage = '';
    try {
      await fn();
    } finally {
      busy = false;
    }
  }

  function handleCreate(): void {
    void withBusy(async () => {
      await client.connect();
      matchActive = false;
      const result = await client.createRoom();
      if (!result.ok) errorMessage = describeError(result.error.code, result.error.message);
      else session = client.savedSession;
    });
  }

  function handleJoin(codeInput = joinCode): void {
    void withBusy(async () => {
      await client.connect();
      matchActive = false;
      const result = await client.joinRoom(codeInput.trim().toUpperCase());
      if (!result.ok) errorMessage = describeError(result.error.code, result.error.message);
      else session = client.savedSession;
    });
  }

  function handleReady(): void {
    if (me === undefined) return;
    void withBusy(async () => {
      const result = await client.setReady(!me.ready);
      if (!result.ok) errorMessage = describeError(result.error.code, result.error.message);
    });
  }

  function handleLeave(): void {
    void withBusy(async () => {
      await client.leaveRoom();
      room = null;
      session = null;
      matchActive = false;
      controller = null;
    });
  }

  function handleRematch(): void {
    void withBusy(async () => {
      const result = await client.requestRematch();
      if (!result.ok) errorMessage = describeError(result.error.code, result.error.message);
      else rematchVoted = true;
    });
  }

  async function copyLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(shareLink);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      copied = false;
    }
  }

  onMount(() => {
    let cancelled = false;
    setMusicScene('menu');
    setMusicDanger(false);
    void (async () => {
      try {
        await client.connect();
        const resumed = await client.resumeIfSaved();
        if (cancelled) return;
        if (resumed !== null && resumed.ok) {
          session = { code: resumed.code, playerId: resumed.playerId, token: resumed.token };
          room = resumed.room;
        } else if (initialCode.length === 6) {
          handleJoin(initialCode);
        }
      } catch {
        if (!cancelled) errorMessage = 'Could not reach the multiplayer server.';
      }
    })();
    return () => {
      cancelled = true;
      client.disconnect();
      setMusicDanger(false);
      setMusicScene('menu');
    };
  });
</script>

<div class="mp">
  {#if matchActive && controller !== null && room !== null}
    <MatchView
      {controller}
      {rematchVoted}
      opponentPresent={room.players.length === 2}
      opponentConnected={opponent?.connected === true}
      onRematch={handleRematch}
      onForfeit={handleLeave}
    />
  {:else if room !== null && session !== null}
    <section class="card lobby">
      <h2>Private room</h2>
      <p class="code-row">
        Room code
        <strong class="code" data-testid="mp-room-code">{room.code}</strong>
      </p>
      <div class="share">
        <input
          readonly
          value={shareLink}
          data-testid="mp-share-link"
          aria-label="Invitation link"
        />
        <button onclick={copyLink} data-testid="mp-copy-link">
          {copied ? 'Copied!' : 'Copy link'}
        </button>
      </div>

      <div class="players" data-testid="mp-player-list">
        <div class="player">
          <span class:you={me !== undefined}>You{me?.host === true ? ' · host' : ''}</span>
          {#if me?.ready === true}
            <span class="badge ready">Ready</span>
          {:else}
            <span class="badge">Not ready</span>
          {/if}
        </div>
        <div class="player">
          {#if opponent !== undefined}
            <span>Opponent{opponent.host ? ' · host' : ''}</span>
            {#if !opponent.connected}
              <span class="badge waiting">Reconnecting…</span>
            {:else if opponent.ready}
              <span class="badge ready">Ready</span>
            {:else}
              <span class="badge">Not ready</span>
            {/if}
          {:else}
            <span class="dim">Waiting for an opponent…</span>
            <span class="badge waiting">Share the link</span>
          {/if}
        </div>
      </div>

      <p class="status" data-testid="mp-status" aria-live="polite">
        {#if opponent === undefined}
          Share the invite link or room code with your opponent.
        {:else if !opponent.connected}
          Opponent disconnected — their seat is held for {Math.round(RECONNECT_GRACE_MS / 1000)}s.
        {:else if me?.ready === true && opponent.ready}
          Starting…
        {:else if me?.ready === true}
          Waiting for your opponent to ready up.
        {:else}
          Ready when you are — the match starts when both players are ready.
        {/if}
      </p>

      <div class="actions">
        <button class="primary" onclick={handleReady} disabled={busy} data-testid="mp-ready">
          {me?.ready === true ? 'Unready' : 'I’m ready'}
        </button>
        <button onclick={handleLeave} disabled={busy} data-testid="mp-leave">Leave</button>
      </div>
    </section>
  {:else}
    <section class="card join">
      <h2>Multiplayer</h2>
      <p class="dim">
        Create a private room for two players, or join with a code or invitation link.
      </p>

      <div class="join-row">
        <input
          bind:value={joinCode}
          maxlength="6"
          placeholder="ROOM CODE"
          aria-label="Room code"
          data-testid="mp-join-input"
          oninput={() => (joinCode = joinCode.toUpperCase())}
        />
        <button
          onclick={() => handleJoin()}
          disabled={busy || joinCode.trim().length !== 6}
          data-testid="mp-join-button"
        >
          Join
        </button>
      </div>

      <div class="or"><span>or</span></div>

      <button class="primary" onclick={handleCreate} disabled={busy} data-testid="mp-create">
        Create private room
      </button>

      {#if errorMessage !== ''}
        <p class="error" role="alert" data-testid="mp-error">{errorMessage}</p>
      {/if}
    </section>
  {/if}
</div>

<style>
  .mp {
    display: flex;
    justify-content: center;
    margin-top: 18px;
  }

  .card {
    background: var(--coal);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    padding: 18px;
    width: min(500px, 92vw);
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  h2 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-family: var(--font-display);
    font-weight: 400;
    font-size: 13px;
    letter-spacing: 0.08em;
    color: var(--dim);
  }

  h2::before {
    content: '';
    width: 7px;
    height: 7px;
    background: var(--magenta);
    flex: none;
  }

  .dim {
    margin: 0;
    color: var(--dim);
    font-size: 14px;
    line-height: 1.65;
  }

  .code-row {
    margin: 0;
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    color: var(--dim);
    font-size: 13px;
    letter-spacing: 0.04em;
  }

  .code {
    font-family: var(--font-display);
    font-size: 24px;
    letter-spacing: 0.16em;
    color: var(--cyan);
    font-variant-numeric: tabular-nums;
    text-shadow: 2px 0 0 rgb(255 92 240 / 40%);
  }

  .share {
    display: flex;
    gap: 8px;
  }

  .share input {
    flex: 1;
    min-width: 0;
    background: var(--coal-2);
    border: 1px solid var(--line);
    color: var(--dim);
    padding: 8px 10px;
    font-family: var(--font-body);
    font-size: 13px;
  }

  .players {
    display: grid;
    gap: 6px;
  }

  .player {
    display: flex;
    justify-content: space-between;
    align-items: center;
    background: var(--coal-2);
    border: 1px solid var(--line);
    padding: 8px 10px;
    font-size: 13px;
  }

  .you {
    color: var(--cyan);
  }

  .badge {
    font-size: 12px;
    letter-spacing: 0.04em;
    color: var(--dim);
    border: 1px solid var(--line);
    padding: 2px 8px;
  }

  .badge.ready {
    color: var(--yellow);
    border-color: rgb(255 217 61 / 45%);
  }

  .badge.waiting {
    color: var(--magenta);
    border-color: rgb(255 92 240 / 45%);
  }

  .status {
    margin: 0;
    min-height: 2.6em;
    color: var(--dim);
    font-size: 14px;
    line-height: 1.6;
  }

  .actions {
    display: flex;
    gap: 8px;
  }

  .actions button {
    flex: 1;
  }

  .join-row {
    display: flex;
    gap: 8px;
  }

  .join-row input {
    flex: 1;
    background: var(--coal-2);
    border: 1px solid var(--line);
    color: var(--cyan);
    padding: 9px 12px;
    font-family: var(--font-display);
    font-size: 18px;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    font-variant-numeric: tabular-nums;
  }

  .join-row input::placeholder {
    color: var(--dim);
    font-size: 14px;
    letter-spacing: 0.08em;
  }

  .or {
    display: flex;
    align-items: center;
    gap: 10px;
    color: var(--dim);
    font-size: 12px;
    letter-spacing: 0.08em;
  }

  .or::before,
  .or::after {
    content: '';
    flex: 1;
    height: 2px;
    background-image: conic-gradient(
      var(--line) 25%,
      transparent 0 50%,
      var(--line) 0 75%,
      transparent 0
    );
    background-size: 6px 6px;
  }

  .error {
    margin: 0;
    color: var(--magenta);
    font-size: 14px;
    line-height: 1.6;
    border-left: 3px solid var(--magenta);
    padding-left: 10px;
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

  button:hover:not(:disabled) {
    border-color: var(--cyan);
    color: var(--cyan);
  }

  button:disabled {
    opacity: 0.45;
    cursor: default;
  }

  button.primary {
    background: var(--cyan);
    border-color: var(--cyan);
    color: var(--ink);
  }

  button.primary:hover:not(:disabled) {
    background: #9ffcf8;
    color: var(--ink);
  }
</style>
