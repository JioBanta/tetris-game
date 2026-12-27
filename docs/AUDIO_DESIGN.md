# Audio Design — Refinement Phase (Procedural "CGA Arcade Synth")

## 1. Direction & licensing evaluation (presented before replacement)

| Candidate | License (verified live unless noted) | Verdict |
|---|---|---|
| OpenGameArt "5 Chiptunes (Action)" — Juhani Junkala / SubspaceAudio | **CC0** (page states CC0; 49.6 MB zip) | Licensing OK, but adds multi-MB payload (49 MB archive), no adaptive layers, clashes with zero-asset threshold |
| Eric Skiff — Resistor Anthems | **CC-BY 4.0** (page states attribution required: "Music: Eric Skiff - Song - Resistor Anthems - ericskiff.com/music") | Attribution obligation + MP3 payload; not chosen for MVP |
| itch.io hyperpixel "33 free chiptune loops" | **Not verified** (page not fetched in this audit) | Not incorporated; license must be confirmed per-pack before any use |
| itch.io yema7582 "Puzzle Loops Vol 1" | **Not verified** (page not fetched in this audit) | Not incorporated |

**Recommended direction (implemented): original procedural "CGA Arcade Synth".** Zero assets, zero
licensing/attribution obligations, and the only option that supports per-scene adaptive layers without
loading large audio files. Candidate arrangements considered:
- **A (v1, superseded by §6):** 16-bar, ~37 s loop at ~111 BPM over Am–F–C–G / Am–F–Em–G; triangle/sine
  voices, unfiltered-noise percussion, two bar motifs for the lead.
- B: slow 8-bar menu-only pad loop (rejected: players spend most time in gameplay; one loop must serve both).
- C: external CC0 pack loop (rejected above: payload, no layers, still needs procedural SFX).

## 2. Sound effects (all synthesized, routed through `sfxBus`)

| Event | Sound | Character |
|---|---|---|
| Move left/right | `move` | 300→250 Hz sine, 32 ms, cooldown 26 ms (DAS repeats stay subtle) |
| Rotate CW / CCW | `rotateCw` / `rotateCcw` | triangle glide up/down, 45 ms |
| Soft drop | `softDrop` | 170→150 Hz sine tick 22 ms, cooldown 38 ms (start + each predicted row) |
| Piece lock | `lock` | triangle thump 150→70 Hz + short noise; **suppressed ≤55 ms after hardDrop** |
| Hard drop | `hardDrop` | sine dive 190→48 Hz + triangle body + noise impact (one satisfying hit) |
| Hold/swap | `hold` | two-note triangle 330→392→523 |
| Spawn | `spawn` | feather sine 220→247 Hz (not played inside lock/hold batches; once on start) |
| Line clear | `clear` | rising triangle arp + sine sparkle; 3 / 4 / 5 notes for 1 / 2 / 3 lines |
| Tetris | `tetris` | 5-note arp + sine octave sparkle + noise shimmer |
| Combo | `combo` | rising sine blip layered after clear; pitch lifts a whole tone per consecutive clear (cap 8) |
| Level up | `level` | 4-note triangle rise + high sparkle |
| Incoming garbage | `garbage` | low saw pulses (98–110 Hz) + noise rumble, cooldown 140 ms |
| Run start | `start` | 4-note rising triangle arp + low sine thump (replaces the old spawn blip at start) |
| Countdown / GO | `countdown` / `go` | 660 Hz tick / 990 Hz triangle |
| Game over / win / lose / draw | `gameOver` / `win` / `lose` / `draw` | distinct short motifs + low thud where apt |

No harsh square-wave beeps in feedback (soft square only as a quiet lead sub-voice in music); peak voice
gains ≤0.5 before bus; all envelopes attack ≤12 ms and decay ≤0.3 s; per-sound cooldowns; spawn/lock
dedupe. **Dedupe on reconciliation**: multiplayer SFX only fire from `controller.drainEvents()` (local
predicted actions/ticks) and the `onAction` hook for accepted inputs; snapshot reconciliation never emits
sounds. `resetSoundTiming` clears guards for tests.

## 3. Adaptive layers (smooth crossfades, no restarts)

Shared graph: `sfxBus, musicBus -> masterGain -> destination` (`game/audio.ts`). Music layers: bass, pad,
drums, lead, danger — each a GainNode on the music bus; targets update via `setTargetAtTime(…, 0.35 s)`
on every scheduler tick.

| Scene | bass | pad | drums | lead | danger |
|---|---|---|---|---|---|
| menu (SP idle/paused/game over, MP join/closed) | 0.6 | 1 | 0 | 0 | 0 |
| lobby (MP room) | 0.7 | 0.9 | 0.2 | 0.15 | 0 |
| solo (SP playing) | 0.95 | 0.6 | 0.75 | 0.85 | 0 |
| versus (MP countdown/match/result) | 1 | 0.6 | 1 | 1 | 0 |
| danger (adds on solo/versus) | + | + | + | + | 1 |

Danger condition: solo stack height ≥ 15 visible rows; versus if self board top 4 visible rows occupied
(predicted state) or opponent public board top 4 rows non-empty. `ADAPTIVE MUSIC` off ⇒ static full
arrangement (bass 0.9/pad 0.8/drums 0.85/lead 0.9, danger 0). Layer voices are only scheduled when their
target > 0.01 (CPU saving in menu/lobby).

## 4. Controls & persistence

- Marquee: `AUDIO ▾` opens panel with MASTER / MUSIC / SFX sliders (0–100) and `ADAPTIVE MUSIC`
  checkbox; `SFX ON/OFF` and `MUSIC ON/OFF` remain independent quick mutes (`tetris.sfx.v1`,
  `tetris.music.v1`); volumes + adaptive stored in `tetris.audio.v2` (clamped, tolerant storage).
- Shared AudioContext created lazily; first pointer/key gesture unlocks (`installAudioUnlock`); enabling
  SFX plays a confirmation tone; persisted `MUSIC ON` starts on next gesture. Background-tab scheduler
  resyncs instead of bursting. All audio calls are try/catch-swallowed; no audio API ⇒ silent game.
- Music starts/stops only via the toggle; scene/danger changes never restart the loop. Cleanup: App
  onMount teardown stops music and removes listeners; MatchView clears `controller.onAction` and danger.

## 5. Integration boundaries & verification

Audio never touches engine, protocol, server, or match state (only reads state/events/action hooks).
`GameSession.onAction` and `MatchController.onAction` are presentation hooks for accepted inputs
(move/rotate/soft-drop); engine `GameEvent[]` feed clear/level/lock/spawn/hold/gameOver; MP uses predicted
`drainEvents()` only.

- Unit (135 total): `audio.test.ts` (settings clamp/persist/tolerance), `sound.test.ts` (all 19 sounds make
  sound with peaks ≤0.5; hardDrop→lock dedupe; move/softDrop cooldowns; distinct sounds not throttled),
  `music.test.ts` (pure `layerTargets` scene/danger/adaptive mapping, scheduling continues across scene
  changes without restart, stop halts), plus existing tests.
- Browser e2e (37 total): `audio.spec.ts` — panel values drive shared master/music/sfx gains, persist
  across reload, adaptive checkbox persists; music scheduling continues across solo scene/pause changes
  with no errors. `ui-polish.spec.ts` — SFX silent when muted, confirmation tone on enable; MUSIC toggle
  schedules oscillators only while ON.
- Build/perf impact: JS 137.35 → **149.40 kB** (gzip 46.61 → **50.45 kB**, +3.84 kB gzip); CSS 20.42 →
  21.20 kB (gzip 4.08). Frame cadence 16.53 ms avg / p95 16.7 / max 16.8 (~60 fps); JS heap 2,619 →
  2,864 KB after 20 restarts/switches (post-GC). No server/protocol changes.
- **Listening check limitation:** this environment is headless (no audio output/ears). Automated tests
  verify scheduling, gain levels, envelopes bounds, dedupe, persistence and error-free execution — they
  **cannot judge musicality or mix by ear**. A human listening pass (headphones + laptop speakers,
  Windows/Chrome/Firefox/WebKit) is still required and is recorded as an open verification item.

## 6. Soundtrack v2 — "Korobeiniki" arrangement (supersedes the v1 loop above)

**Why:** v1 was a generic A-minor loop built from raw oscillators and unfiltered white noise (harsh hats,
no space, static tempo). v2 keeps the zero-asset / zero-license approach but uses the public-domain Russian
folk tune *Korobeiniki* (the melody Tetris is known for; the tune is PD, the arrangement and sound design
are original) and proper synthesis.

- **Form:** 32 bars = two passes of the 16-bar tune. Pass 2 is denser (16th arp, four-on-the-floor drums
  throughout, octave-up pulse shimmer on the lead) so the loop does not fatigue. Progression
  Am–Am–E–Am–Dm–C–E–Am / Am–G–F–E–Am–G–Am–E; melody transcribed in `MELODY` (unit-tested: every bar fills
  exactly 16 sixteenths).
- **Voices:** 25% band-limited pulse lead (vibrato on held notes, dotted-8th tempo-synced echo); detuned
  saw-pair pad with filter swell, **sidechain-ducked by the kick**; filtered-saw + sine-sub 8th-note bass;
  12.5% pulse pluck arp; synthesized kick (pitch sweep + click), snare (band-passed noise + tone), hats
  (high-passed noise, closed/open); danger layer = urgent high 16th pulse + hat ticks.
- **Space:** shared convolution reverb (`audio.ts`, synthetic seeded 1.5 s IR) fed per layer; master bus now
  runs through a `DynamicsCompressor` limiter (note: Chromium applies automatic makeup gain, so it also
  raises overall level).
- **Level-driven tempo:** `setMusicLevel(level)` — in solo/versus the step time shrinks 1.8 % per level
  (cap level 13, ≈ +21 %) and +4 % in danger; menu/lobby always use the base 140 BPM (`musicStepSeconds`).
- **Layer map changes:** menu now hums the theme softly (lead 0.4, no drums/arp) instead of pad-only;
  lobby lead 0.55 / drums 0.25; solo pad 0.7 / lead 1; versus unchanged shape. The arp lives on the lead
  layer and is gated by drums ≥ 0.3. `adaptive: false` mapping unchanged.
- **Robustness:** every optional node (filters, delay, convolver, periodic wave, compressor) is
  feature-detected; a minimal AudioContext still plays the core voices. Non-finite level is sanitized.
- **Measured (offline render via `scripts/measure-music.mjs`, default volumes, Chromium 44.1 kHz):**
  per-stem RMS (dBFS) lead −27.0 / bass −28.3 / drums −29.4 / pad −35.7 / danger −38.3 (lead was −37.5 and
  danger −56.5 before balancing); full mix peak −1.8 dBFS, RMS ≈ −23.8 dBFS steady (±1 dB) across all 32
  bars, **0 clipped samples**, DC offset ≈ 0; spectrum share <120 Hz 19 % / 120–500 Hz 41 % / 0.5–2 kHz
  34 % / 2–6 kHz 5 % / >6 kHz 1 %. Menu scene RMS ≈ −30 dBFS.
- **Still open (cannot be verified headless):** subjective musicality, hat brightness, and whether the
  default music level feels right next to the SFX. Rendered WAVs of each scene can be produced with the
  script above for a listening pass.

Since 2026-12-26 background music is **on by default** (it starts on the first gesture, as
browsers require) until the player turns it off.
