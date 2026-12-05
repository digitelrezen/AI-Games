import { FreeCamera, Scene, Vector3 } from '@babylonjs/core';
import { GameConfig, AUDIO } from '../../game/GameConfig';
import type { AudioEngine } from '../../audio/AudioEngine';
import { Keybinds } from '../../input/Keybinds';
import type { MovementSource } from '../../input/MovementSource';
import { inputProbe } from '../../input/InputProbe';

/**
 * DOM button bitmask for a `MouseN` key code (0 = not a mouse key).
 * Mouse1..6 = physical buttons 0..5; the bitmask is what pointer events'
 * `buttons` property reports (2 = RMB).
 */
function mouseBitFor(key: string): number {
  const m = /^Mouse([1-6])$/.exec(key);
  return m ? 1 << (Number(m[1]) - 1) : 0;
}

/**
 * First-person player controller (task 2 — VELOCITY-BASED GROUNDED MODEL).
 *
 * This is the load-bearing decision (architecture.md §15.1): position +
 * velocity are the source of truth, the camera follows position, and the
 * model is:
 *  - GROUND + input: velocity set directly toward the desired direction
 *    (snappy, arcade feel — unchanged from step 1).
 *  - GROUND, no input: friction decay (snappy stop).
 *  - AIR: horizontal velocity is PRESERVED (airAcceleration = 0 by default)
 *    and gravity only affects y. Jumping never slows you down — that IS
 *    the bunny hop.
 *  - JUMP BUFFER (0.12 s): press jump slightly before landing → jumps on land.
 *  - COYOTE TIME (0.1 s): walk off a ledge, jump within the window → still jumps.
 *  - CROUCH (ctrl): slower + lower eye. Hold = while pressed; toggle = until
 *    pressed again (binding mode, user-selectable in keybinds).
 *  - SLIDE (ctrl while running fast): speed boost with linear decay over
 *    slide.duration, low eye, reduced steering. Hold ends it on release;
 *    toggle lets it run out (or ends it on re-press).
 *
 * Input comes from a `MovementSource` (task 4): `Keybinds` for the human
 * player, `BotBrain` for squad bots — so player and bot share this exact
 * physics/feel model (decision 3). This class owns no key listeners of its
 * own in bot mode (pointer lock is mouse-side and is player-only).
 * Sensitivity/FOV come from SettingsSystem via applySettings(); movement
 * stats come from an optional PlayerStats provider (wired in task 7).
 */
export interface PlayerControllerOptions {
  /** Movement input source. Default: a fresh `Keybinds` (human player). */
  input?: MovementSource;
  /** Bot mode: no camera attach, no canvas/document listeners. */
  bot?: boolean;
}
export class PlayerController {
  readonly camera: FreeCamera;
  /** Eye position (world). The camera follows it. */
  readonly position = new Vector3(0, GameConfig.player.eyeHeight, 0);
  /** Ground speed (m/s) — admin panel readout / debug probes. */
  get speed(): number {
    return this.velocity.length();
  }
  /** Movement input source — `Keybinds` (player) or `BotBrain` (bots). */
  readonly input: MovementSource;
  /** True for squad bots (no pointer lock / canvas listeners). */
  readonly bot: boolean;
  /** Shared human keybinds, when this controller is the player's. */
  get keybinds(): Keybinds | null {
    return this.input instanceof Keybinds ? this.input : null;
  }
  private velocity = new Vector3();
  private yaw = 0;
  private pitch = 0;
  private onGround = true;
  /** Floor level this controller clamps to (zones/heights set it later). */
  private groundY = 0;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private crouching = false;
  /** Seconds of slide remaining (0 = not sliding). */
  private slideTime = 0;
  private slideStartSpeed = 0;
  private slideDir = new Vector3(0, 0, 1);
  private sensitivity: number;
  private canvas: HTMLCanvasElement;
  private collisionCheck: (pos: Vector3) => Vector3;
  /** Optional live stat source (task 7 wires PlayerStats.snapshot()). */
  private statsProvider?: () => Record<string, number>;

  /** Set false by the game while the dev panel has keyboard focus. */
  inputEnabled = true;
  /** Set false by the game while a UI screen (creation/settings/inventory/
   *  menu/console/map) is up — the GUI needs a free mouse, so neither the
   *  click nor the press may capture the pointer. Distinct from
   *  `inputEnabled`, which ALSO requires the pointer to be LOCKED
   *  (2026-12-05 "trapped mouse" fix): an unlocked free mouse may request
   *  the lock (that is the re-capture path), but may not drive gameplay
   *  input — otherwise a Ctrl held for crouch pairs with W into the
   *  browser's reserved Ctrl+W and the tab closes while the player is
   *  mid-sentence. Browser FPS games all work this way: lock lost =
   *  input dead + "click to resume". */
  lockRequestable = true;
  /** User settings fov (ADS zooms from this; applySettings updates it). */
  private baseFov = 1.05;
  /** Aiming (ADS) right now — FOV zoomed, movement slowed. */
  private ads = false;
  /** True for ONE frame when the ads binding transitions (either
   *  direction) — captured in update() BEFORE input.endFrame() (the edge
   *  detector's prevDown refreshes there, after which pressed() is
   *  always false). Game uses it to re-fire a held semi when the aim
   *  state flips (user 2026-12-04: "the gun doesnt shoot when i ads"). */
  adsEdge = false;
  get isAds(): boolean {
    return this.ads;
  }
  /** Per-weapon ADS FOV in radians (Game sets it from the current weapon's
   *  `ads.fov`; null = fall back to settings fov × GameConfig.ads.fovScale). */
  adsFov: number | null = null;
  /** Last preview sway angle (radians) — drives previewOffset(). */
  private previewSide = new Vector3();
  /**
   * Lateral offset applied to the AVATAR while the creation screen is up
   * (the centered panel covers anything at screen center, and the look
   * target IS the player position). Sign picked by live screenshot: the
   * cat must land LEFT of the panel.
   */
  previewOffset(): Vector3 | null {
    return this.preview ? this.previewSide : null;
  }
  /**
   * Creation-screen preview mode: the camera orbits the avatar (which
   * stands at the controller's own position, i.e. BELOW the FPS eye —
   * invisible from it) so the player can actually SEE their class tint +
   * skin pick before launch. Movement/ground integration is paused; the
   * normal update re-pins the camera to the eye on the first non-preview
   * frame. yaw/pitch are untouched, so the first-person view resumes with
   * its last heading.
   */
  preview = false;
  /**
   * Preview framing (2026-12-03 select/inventory rework): 'select' puts the
   * avatar ~30% from the LEFT edge (character-select stage); 'center' puts
   * it dead centre (inventory screen). Both orbit the player position.
   */
  previewFrame: 'select' | 'center' = 'center';
  private previewYaw = 0;

  constructor(
    canvas: HTMLCanvasElement,
    scene: Scene,
    spawn: Vector3,
    collisionCheck: (pos: Vector3) => Vector3,
    opts: PlayerControllerOptions = {}
  ) {
    this.canvas = canvas;
    this.collisionCheck = collisionCheck;
    this.input = opts.input ?? new Keybinds();
    this.bot = opts.bot ?? false;
    this.sensitivity = GameConfig.player.mouseSensitivity;
    this.position.copyFrom(spawn);

    this.camera = new FreeCamera('playerCamera', this.position.clone(), scene);
    this.camera.minZ = 0.05;
    this.camera.maxZ = 2000;
    this.camera.fov = 1.05;
    if (this.bot) return;
    this.camera.attachControl(canvas, true);
    // We drive look + movement ourselves; drop Babylon's default inputs.
    const kb = this.camera.inputs.attached.keyboard;
    if (kb) this.camera.inputs.remove(kb);
    const mouse = this.camera.inputs.attached.mouse;
    if (mouse) this.camera.inputs.remove(mouse);

    canvas.addEventListener('click', this.onCanvasClick);
    canvas.addEventListener('pointerdown', this.onCanvasPointerDown);
    document.addEventListener('pointerlockchange', this.onLockChange);
    document.addEventListener('pointerlockerror', this.onLockError);
    document.addEventListener('mousemove', this.onMouseMove);
  }

  get isLocked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  /** Current view direction (unit vector). */
  get forward(): Vector3 {
    const cp = Math.cos(this.pitch);
    return new Vector3(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
  }

  /** Current horizontal speed (m/s). */
  get hSpeed(): number {
    return Math.sqrt(this.velocity.x * this.velocity.x + this.velocity.z * this.velocity.z);
  }

  get isSliding(): boolean {
    return this.slideTime > 0;
  }

  /** Crouch only (NOT counting a slide) — the avatar's midsection bend
   *  picks different depths for the two low states. */
  get isCrouched(): boolean {
    return this.crouching && !this.isSliding;
  }

  get isCrouching(): boolean {
    return this.crouching || this.isSliding;
  }

  get grounded(): boolean {
    return this.onGround;
  }

  /** Live stat lookup (items can modify these — task 7 wires the provider). */
  private stat(name: string, fallback: number): number {
    const s = this.statsProvider?.();
    return s && typeof s[name] === 'number' ? (s[name] as number) : fallback;
  }

  /** Current eye height for crouch/slide state (public: the actor body
   *  anchors to position - eyeHeight, i.e. the feet). */
  eyeHeight(): number {
    const m = GameConfig.player;
    if (this.isSliding) return m.slide.eyeHeight;
    if (this.crouching) return m.crouch.eyeHeight;
    return GameConfig.player.eyeHeight;
  }

  /** Sensitivity/FOV from SettingsSystem (game calls on settings change). */
  applySettings(s: { mouseSensitivity: number; fov: number }): void {
    this.sensitivity = s.mouseSensitivity;
    this.baseFov = s.fov;
    if (!this.ads) this.camera.fov = s.fov; // ADS owns the fov while aiming
  }

  setStatsProvider(p: (() => Record<string, number>) | undefined): void {
    this.statsProvider = p;
  }

  /** Small upward view kick when firing. */
  addRecoil(amount: number): void {
    this.pitch = Math.min(GameConfig.player.maxPitch, this.pitch + amount);
  }

  /** Make the (bot) look horizontally toward a world-space direction —
   *  pitch resets to level. Player look is mouse-driven; bots use this. */
  setLookDir(dir: Vector3): void {
    if (dir.lengthSquared() < 1e-9) return;
    this.yaw = Math.atan2(-dir.x, dir.z);
    this.pitch = 0;
  }

  /** Re-point the collision resolver (map hot-swap, 2026-12-04): the
   *  resolver closes over the OLD map's colliders array, so a map swap
   *  must hand the actor the new map's live array. */
  setCollisionCheck(fn: (pos: Vector3) => Vector3): void {
    this.collisionCheck = fn;
  }

  teleport(pos: Vector3): void {
    this.position.copyFrom(pos);
    this.velocity.set(0, 0, 0);
    this.onGround = true;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.crouching = false;
    this.slideTime = 0;
  }

  /** Last frame's movement-input state (sprint-toggle auto-release edge). */
  private wasMoving = false;

  /** True while the actor is downed/dead — a downed player must NOT
   *  re-capture the pointer (Game.update overwrites inputEnabled every
   *  frame, so it cannot carry the down state). */
  downed = false;
  /** Optional SFX engine (Game wires the player's; bots stay silent —
   *  no 3D panning yet, so bot steps would be indistinguishable). */
  sfx: AudioEngine | null = null;
  /** Distance walked since the last footstep SFX (m). */
  private footstepAccum = 0;

  /**
   * Sprint TOGGLE (user spec 2026-12-03: "just tap it and it is on.. and
   * then tap it or stop moving to turn it off"): a latched sprint releases
   * itself when the player STOPS moving (input edge true -> false). Tapping
   * while standing still latches ON and stays on (the player may tap before
   * walking) until the next tap, or until the player walks and then stops;
   * tapping the bound key again always releases (Keybinds toggle logic).
   */
  private releaseSprintOnStop(hasInput: boolean): void {
    if (
      this.inputEnabled &&
      this.input.getBinding('sprint')?.mode === 'toggle' &&
      this.input.isDown('sprint') &&
      !hasInput &&
      this.wasMoving
    ) {
      this.input.setToggled?.('sprint', false);
    }
  }

  update(dt: number): void {
    const cfg = GameConfig.player;
    const mv = cfg; // tuning values live directly on player (GameConfig)

    // --- creation-screen preview: camera sways gently at a fixed radius,
    //     the actor re-pins the avatar with previewOffset() (sideways of
    //     the look target) so the centered panel doesn't cover the cat.
    //     Movement/ground integration is paused; the normal update re-pins
    //     the camera to the eye on the first non-preview frame. ---
    if (this.preview) {
      this.ads = false; // preview framing always frames at the base FOV
      this.previewYaw += dt; // clock
      const a = Math.sin(this.previewYaw * 0.35) * 0.25;
      // FOV-adaptive framing: solve the horizontal radius so the model's
      // vertical span fills a fixed 80% of the half-FOV. The cat then frames
      // identically at any user FOV (settings 0.6–1.6 rad) and any resolution
      // — the select shift below is a pixel computation, so wide displays stay
      // correct. (Legacy fixed r=3.0 made the cat look huge/cropped at
      // narrow FOVs.) All heights are relative to the floor (root origin).
      // 2026-12-03: constants re-tuned for the UPRIGHT bipedal cat (eyes at
      // y 1.7 = FPS eye, ear tips ~2.0, feet at 0).
      const RISE = 0.4; // camera above the eye (matches the set below)
      const AIM = 0.65; // target below the eye (= world 1.05, mid-torso)
      const TOP = 2.0; // ear tips above the floor
      const MARGIN = 0.2; // breathing room beyond the model extremes
      const Hc = this.position.y + RISE; // camera height above the floor
      const goal = 0.8 * (this.camera.fov / 2);
      const spread = (r: number): number =>
        Math.max(
          Math.atan((RISE + AIM) / r) - Math.atan((Hc - TOP - MARGIN) / r),
          Math.atan((Hc + MARGIN) / r) - Math.atan((RISE + AIM) / r)
        );
      let lo = 0.5, hi = 12;
      for (let i = 0; i < 8; i++) {
        const mid = (lo + hi) / 2;
        if (spread(mid) > goal) lo = mid;
        else hi = mid;
      }
      const r = (lo + hi) / 2;
      this.camera.position.set(
        this.position.x + Math.sin(a) * r,
        this.position.y + 0.4,
        this.position.z + Math.cos(a) * r
      );
      const avatar = new Vector3(this.position.x, this.position.y - 0.65, this.position.z);
      this.camera.setTarget(avatar); // establish orientation first...
      if (this.previewFrame === 'select') {
        // ...then look PAST the avatar (to its right) so the avatar lands
        // LEFT of frame centre — the character select layout keeps its
        // right column clear. The CreationScreen px frame (1560 wide,
        // centred) puts the stage-zone centre 328px left of the canvas
        // centre at ANY resolution, so the shift is a fixed pixel offset
        // converted to world units (reads live fov + canvas size so user
        // settings scale the framing correctly).
        // Screen-right = Cross(Up, forward) in Babylon's left-handed system
        // (the same convention as rightFlat() — field-proven when the
        // 2026-12-03 A/D fix made D steer screen-right again).
        const forward = avatar.subtract(this.camera.position).normalize();
        const right = Vector3.Cross(Vector3.Up(), forward).normalize();
        const halfW = r * Math.tan(this.camera.fov / 2);
        const aspect =
          this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
        const shiftPx = 328; // canvas centre -> stage-zone centre
        const shift =
          shiftPx * (2 * halfW * aspect) / Math.max(1, this.canvas.clientWidth);
        this.camera.setTarget(avatar.add(right.scale(shift)));
      }
      // No avatar re-pin: the target shift (select) or the centre framing
      // does the work. (Legacy: the centered creation panel needed the cat
      // nudged aside; the panel now lives in the right column.)
      this.previewSide.set(0, 0, 0);
      this.adsEdge = this.input.pressed('ads');
      this.input.endFrame();
      return;
    }

    // --- desired direction from the movement source ---
    // A directed move (BotBrain) is a world-space direction and wins over
    // the 4-cardinal-key model, which it does not use.
    const desired = new Vector3();
    if (this.inputEnabled) {
      const directed = this.input.directedMove?.();
      if (directed && directed.lengthSquared() > 1e-6) {
        desired.copyFrom(directed).normalize();
      } else {
        if (this.input.isDown('forward')) desired.addInPlace(this.forwardFlat());
        if (this.input.isDown('back')) desired.subtractInPlace(this.forwardFlat());
        if (this.input.isDown('right')) desired.addInPlace(this.rightFlat());
        if (this.input.isDown('left')) desired.subtractInPlace(this.rightFlat());
      }
    }
    const hasInput = desired.lengthSquared() > 1e-6;
    if (hasInput) desired.normalize();

    // Sprint TOGGLE (user spec 2026-12-03): a latched sprint releases itself
    // when the player stops moving — see releaseSprintOnStop.
    this.releaseSprintOnStop(hasInput);
    this.wasMoving = hasInput;

    const sprinting = this.inputEnabled && this.input.isDown('sprint') && !this.crouching && !this.isSliding;
    // ADS (user spec 2026-12-03: "right mouse aim down sites"): zoom the
    // FOV and slow the movement while the bound button is held. Gated on
    // the LOCK (2026-12-05): with a free mouse the RMB press must not
    // zoom the view — you can't aim without the capture, and the latch
    // below re-arms the real hold the moment the lock lands. Never
    // active during a slide (the slide owns the body) or in preview.
    this.ads = this.inputEnabled && this.isLocked && this.input.isDown('ads') && !this.isSliding;
    // ADS latch across a lock loss (see adsHeldAtLockLoss): the OS never
    // re-fires pointerdown for a button that is already down, so if the
    // lock dropped while RMB was held, the matching pointerup is the ONLY
    // release signal that ever arrives. While the binding's key is still
    // in the user-held set (real press, no release yet), re-assert it
    // every frame: when the lock lands the aim re-arms; when the real
    // pointerup arrives the set empties and the latch drops. If the
    // release was EATEN by a driver the latch persists until the user's
    // next press+release pair, which cleans the set — nothing sticks
    // forever. (The raw `buttons` bitmask was the old ground truth but is
    // corrupted by the user's mouse driver — buttons=2 on an RMB press —
    // so the CODE-based held set is what we trust, 2026-12-05.)
    if (this.adsHeldAtLockLoss) {
      const b = this.input.getBinding('ads');
      // NOTE: call through the source object — a detached method reference
      // would run with `this` undefined and throw mid-update (a dropped
      // lock would then kill the whole game loop).
      const isUserHeld = (k: string): boolean =>
        this.input.isUserHeld ? this.input.isUserHeld(k) : false;
      const held = b ? b.keys.filter((k) => isUserHeld(k)) : [];
      if (held.length > 0) {
        if (this.inputEnabled && this.isLocked) {
          for (const k of held) this.input.setHeld?.(k, true);
        }
        // still physically held: keep the flag until the release arrives
        // (the menu may open in between — RESUME re-latches on the next
        // run frame)
      } else {
        if (b) {
          for (const k of b.keys) if (mouseBitFor(k) > 0) this.input.setHeld?.(k, false);
        }
        this.adsHeldAtLockLoss = false;
      }
    }
    // No programmatic auto-retry here (2026-12-05): a requestPointerLock
    // outside a user gesture is refused unconditionally, and every
    // refusal restarts Chrome's ~1.25 s cooldown — the old "retry once
    // after 1.4 s" loop was firing inside that restarted window and
    // shooting the user's own clicks in the foot (laptop telemetry:
    // ~15 s of click-refusals after a driver capture-drop). Re-capture
    // now happens on the user's next PRESS (onCanvasPointerDown), which
    // is a user-activation gesture; the 1.3 s throttle keeps attempts
    // outside the 1.25 s cooldown, so at most 2 presses re-capture.
    const baseSpeed =
      (sprinting ? this.stat('sprintSpeed', cfg.sprintSpeed) : this.stat('walkSpeed', cfg.walkSpeed)) *
      (this.crouching ? mv.crouch.speedScale : 1) *
      (this.ads ? cfg.ads.speedScale : 1);

    // --- crouch / slide resolution (contextual: crouch press while fast = slide)
    const crouchDown = this.inputEnabled && this.input.isDown('crouch');
    const crouchPressed = this.inputEnabled && this.input.pressed('crouch');
    const crouchToggle = this.input.getBinding('crouch')?.mode === 'toggle';

    if (this.isSliding) {
      this.slideTime -= dt;
      if (this.slideTime <= 0) {
        this.slideTime = 0;
      } else if (crouchToggle ? crouchPressed : !crouchDown) {
        // hold: release ends the slide; toggle: re-press ends it
        this.slideTime = 0;
      }
    } else if (crouchPressed && this.onGround && this.hSpeed > mv.slide.minSpeed) {
      this.startSlide();
    } else if (crouchPressed && crouchToggle) {
      this.crouching = !this.crouching;
    }
    if (!crouchToggle && this.inputEnabled && !this.isSliding) {
      this.crouching = crouchDown;
    }
    // Jumping stands the player back up (classic)
    if (this.input.pressed('jump') && this.crouching && !this.isSliding) {
      this.crouching = false;
    }

    // --- jump: buffer + coyote ---
    if (this.inputEnabled && this.input.pressed('jump')) {
      this.jumpBufferTimer = mv.jumpBuffer;
    } else {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    }
    if (this.onGround) this.coyoteTimer = mv.coyoteTime;
    else this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);

    if (this.jumpBufferTimer > 0 && (this.onGround || this.coyoteTimer > 0) && !this.isSliding) {
      this.velocity.y = this.stat('jumpVelocity', cfg.jumpVelocity);
      this.onGround = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
    }

    // --- horizontal: slide overrides; ground sets directly; air preserves (bunny hop)
    if (this.isSliding) {
      const t = Math.max(0, this.slideTime) / mv.slide.duration;
      const speed = this.slideStartSpeed * t; // linear decay to 0
      if (hasInput) {
        const lerp = Math.min(1, mv.slide.steerScale * dt * 10);
        this.slideDir.addInPlace(desired.scale(lerp)).normalize();
      }
      this.velocity.x = this.slideDir.x * speed;
      this.velocity.z = this.slideDir.z * speed;
    } else if (this.onGround) {
      if (hasInput) {
        this.velocity.x = desired.x * baseSpeed;
        this.velocity.z = desired.z * baseSpeed;
      } else {
        const f = Math.max(0, 1 - mv.groundFriction * dt);
        this.velocity.x *= f;
        this.velocity.z *= f;
      }
    } else if (mv.airAcceleration > 0 && hasInput) {
      // optional air steering (default 0 = pure bunny hop — no steering mid-air)
      const lerp = Math.min(1, mv.airAcceleration * dt);
      this.velocity.x += (desired.x * baseSpeed - this.velocity.x) * lerp;
      this.velocity.z += (desired.z * baseSpeed - this.velocity.z) * lerp;
    }

    // --- gravity + integrate ---
    this.velocity.y -= cfg.gravity * dt;
    const next = this.position.clone();
    next.x += this.velocity.x * dt;
    next.y += this.velocity.y * dt;
    next.z += this.velocity.z * dt;

    const floorY = this.groundY + this.eyeHeight();
    if (this.onGround) {
      // Glued to the floor: track it in either direction — crouch/slide lowers
      // the eye (snap down) and a higher floor lifts it (snap up).
      next.y = floorY;
      this.velocity.y = 0;
    } else if (next.y <= floorY) {
      next.y = floorY;
      this.velocity.y = 0;
      this.onGround = true;
    }

    this.position.copyFrom(this.collisionCheck(next));

    // --- footstep SFX (task 16): distance-based ticks while grounded and
    //     moving — sprint steps come faster (shorter distance) and a touch
    //     lower (heavier); a slide scuffs the same way. Air time is silent.
    if (this.sfx && !this.preview) {
      const hSpeed = Math.hypot(this.velocity.x, this.velocity.z);
      if (this.onGround && hSpeed > 0.5 && this.inputEnabled) {
        this.footstepAccum += hSpeed * dt;
        const stepDist = this.isSliding ? 3.2 : sprinting ? 2.6 : 2.0;
        if (this.footstepAccum >= stepDist) {
          this.footstepAccum = 0;
          // merge the configured files with a per-mode pitch override
          this.sfx.play('footstep', {
            files: AUDIO.sfx.footstep.files,
            pitch: sprinting || this.isSliding ? 0.85 : 1.0
          });
        }
      } else {
        this.footstepAccum = 0;
      }
    }

    // --- ADS fov zoom (smooth toward the zoomed/base fov) ---
    // Per-weapon FOV (sniper zooms hard, shotgun barely) when the weapon
    // defines one; the legacy global scale is the fallback.
    const targetFov = this.ads ? (this.adsFov ?? this.baseFov * cfg.ads.fovScale) : this.baseFov;
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * cfg.ads.zoomRate);

    // --- apply to camera ---
    // v9.38 camera fix (2026-12-05, corrected): do NOT call setTarget —
    // v9's TargetCamera.setTarget builds orientation through a LookAt-invert
    // -> quaternion -> toEulerAngles round-trip that returns sign-MIRRORED
    // eulers for compound yaw+pitch (pure single-axis rotations round-trip
    // fine, which is why yaw-0 play looked correct for days).
    // The DIRECT-euler path also had a trap: v9's euler->matrix composition
    // uses the OPPOSITE sign convention to v8. v8's setTarget wrote
    // rotation.x = +pitch, rotation.y = +yaw and the resulting matrix's
    // +z axis matched `forward` (the FPS formula
    // (-sin(yaw)cos(pitch), sin(pitch), cos(yaw)cos(pitch))). On v9.38 the
    // same (pitch, yaw) eulers produce a camera whose look direction is the
    // X/Y MIRROR of `forward` for any non-trivial angles (verified live:
    // getDirection() dot forward = -0.014 at yaw 0.77/pitch -0.21, and as
    // low as -0.89 at yaw 1.3/pitch -0.5 — the view renders a mirrored
    // world relative to the mouse-aimed firing ray). Feeding the eulers
    // sign-FLIPPED — rotation.set(-pitch, -yaw, 0) — makes v9's
    // composition output exactly `forward` at every tested angle (dot = 1.0
    // across five yaw/pitch regimes incl. negative yaw and deep pitch).
    // NOTE: an earlier headless "verification" of the un-flipped form was a
    // false positive — it read asArray() index-mixes that happen to agree
    // under the mirror; only cam.getDirection() (and on-screen projection)
    // is immune to that.
    this.camera.position.copyFrom(this.position);
    this.camera.rotation.set(-this.pitch, -this.yaw, 0);
    this.camera.rotationQuaternion = null;
    // pin the up vector so the creation-preview orbit's tilt (which the
    // preview's setTarget bakes into upVector) can't leak into the run
    this.camera.upVector.set(0, 1, 0);
    // keep the view path's reference point LOCAL (+z): TargetCamera's
    // _getViewMatrix multiplies it by the camera rotation, so a world-space
    // direction left behind by a setTarget/orbit call would double-rotate
    // the look direction
    (this.camera as unknown as { _referencePoint: Vector3 })._referencePoint.set(0, 0, 1);

    // capture the aim-state edge BEFORE endFrame refreshes prevDown
    this.adsEdge = this.input.pressed('ads');
    this.input.endFrame();
  }

  private startSlide(): void {
    const mv = GameConfig.player;
    const speed = this.hSpeed;
    if (speed < 0.01) return;
    this.slideDir.set(this.velocity.x / speed, 0, this.velocity.z / speed);
    this.slideStartSpeed = Math.min(speed * mv.slide.boost, mv.slide.maxSpeed);
    this.slideTime = mv.slide.duration;
  }

  /** Flattened view forward (unit). */
  private forwardFlat(): Vector3 {
    const f = new Vector3(this.forward.x, 0, this.forward.z);
    if (f.lengthSquared() < 1e-6) f.set(0, 0, 1);
    return f.normalize();
  }

  private rightFlat(): Vector3 {
    // Babylon v8 is LEFT-HANDED: with forward f and world up, the SCREEN
    // RIGHT vector is Up × f (f × Up is screen LEFT — that is what made
    // D steer left / A steer right, found by the user 2026-12-03).
    return Vector3.Cross(Vector3.Up(), this.forwardFlat()).normalize();
  }

  // ------------------------------------------------------------------ input

  // Pointer-lock state machine. Chrome blocks a PROGRAMMATIC re-request
  // for ~1.25 s after the lock is released, and every FAILED request
  // restarts that cooldown — so a user rapidly re-clicking after an
  // Esc/menu can fail the lock FOREVER (user 2026-12-04: "sometimes i
  // cannot get back in after going to the menu"). Rules: requests are
  // throttled to one per 1.3 s (never re-triggering the cooldown), a
  // refused request (pointerlockerror) is retried ONCE the cooldown has
  // expired, and losing the lock clears every held button so nothing
  // (sprint/ADS) can latch.
  private lastLockRequestAt = 0;
  private lockFailedAt = 0;
  private unlockedAt = 0;
  /** True when the lock dropped while ADS was active — the run path
   *  re-latches the aim on re-capture IF the physical button is still held
   *  (the OS never re-fires pointerdown for a button already down, so
   *  without this the user's "hold RMB + click LMB" sequence loses the ADS
   *  forever after a driver capture-drop — 2026-12-05 "right click and
   *  shoot" report). */
  private adsHeldAtLockLoss = false;
  /** True for ~1.5 s after ANY lock loss — lets Game open-menu logic
   *  tell "Esc while playing" from "menu opened from a GUI screen". */
  get recentlyUnlocked(): boolean {
    return this.unlockedAt > 0 && performance.now() - this.unlockedAt < 1500;
  }

  /** Request pointer lock, gated + throttled (see above). `force` bypasses
   *  the throttle for deliberate re-captures (menu RESUME). `via` labels
   *  the telemetry note (click / pdown / resume) so the collector can tell
   *  which trigger actually recovered the lock. */
  requestLock(force = false, via = 'click'): void {
    // lockRequestable, NOT inputEnabled: a free (unlocked) mouse is the
    // whole point of this path — the click/press re-captures the pointer.
    // (inputEnabled is false exactly when the lock is down, so gating on
    // it would make re-capture impossible.) The GUI-open half of the gate
    // lives in lockRequestable (Game sets it from the screen state).
    if (this.isLocked || !this.lockRequestable || this.downed) return;
    const now = performance.now();
    if (!force && now - this.lastLockRequestAt < 1300) return;
    this.lastLockRequestAt = now;
    inputProbe.note({ e: 'lockreq', via, force });
    const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
    if (p && typeof p.then === 'function') {
      p.then(
        () => inputProbe.note({ e: 'lockres', ok: true, via }),
        () => inputProbe.note({ e: 'lockres', ok: false, via })
      ).catch(() => {});
    }
  }

  private onLockError = (): void => {
    // Request refused (cooldown / no user activation). Stamp it for the
    // telemetry trail — and do NOTHING else (2026-12-05): no auto-retry
    // (see the run-path note) and NO clearHeld — a refused request changes
    // no physical state, and wiping the held set here was destroying the
    // ADS latch's arming evidence on drivers that drop the lock mid-hold.
    this.lockFailedAt = performance.now();
  };

  private onCanvasClick = (): void => {
    // gated: while the creation screen (or console) is up, clicks must NOT
    // capture the pointer — the GUI needs a free mouse
    if (!this.isLocked && this.lockRequestable) this.requestLock(false, 'click');
  };

  /** Re-capture on PRESS, not on click (2026-12-05, the "STILL" fix): the
   *  user's laptop driver corrupts the input stream after an RMB tap —
   *  the lock drops ~1-2 s later with nothing held, and the corrupted
   *  stream means the browser never synthesizes the `click` event the
   *  old re-capture path waited for, so the pointer could stay loose for
   *  15+ s of clicks while every shot bounced off the !locked gate.
   *  `pointerdown` DOES arrive reliably (it is what the telemetry logs)
   *  and IS a user-activation gesture, so a lock request from it is
   *  legitimate. Shares the click path's 1.3 s throttle, so an attempt
   *  inside Chrome's 1.25 s post-release cooldown is followed (next
   *  press, ≥1.3 s later) by one outside it: at most 2 presses. */
  private onCanvasPointerDown = (): void => {
    if (!this.isLocked && this.lockRequestable) this.requestLock(false, 'pdown');
  };

  private onLockChange = (): void => {
    if (this.isLocked) {
      this.unlockedAt = 0;
      this.lockFailedAt = 0;
      this.lastLockRequestAt = 0;
    } else {
      // Losing pointer lock (Esc / driver drop) drops all held keys so
      // nothing sticks. If ADS was active at the moment of the drop —
      // either this frame's value or still in the held set (the release
      // may arrive AFTER this event, or never on a driver that eats it) —
      // remember it: the run path re-latches the binding when the lock
      // comes back while the user-held set still shows the button down
      // (clearHeld alone makes the browser never re-fire the press, which
      // is what broke hold-RMB + click-LMB — 2026-12-05).
      this.adsHeldAtLockLoss = this.inputEnabled && (this.ads || this.input.isDown('ads'));
      this.unlockedAt = performance.now();
      this.input.clearHeld();
    }
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (!this.isLocked || !this.inputEnabled) return;
    this.yaw -= e.movementX * this.sensitivity;
    this.pitch -= e.movementY * this.sensitivity;
    const max = GameConfig.player.maxPitch;
    this.pitch = Math.max(-max, Math.min(max, this.pitch));
  };

  dispose(): void {
    this.canvas.removeEventListener('click', this.onCanvasClick);
    this.canvas.removeEventListener('pointerdown', this.onCanvasPointerDown);
    document.removeEventListener('pointerlockchange', this.onLockChange);
    document.removeEventListener('pointerlockerror', this.onLockError);
    document.removeEventListener('mousemove', this.onMouseMove);
    this.input.dispose();
    this.camera.dispose();
  }
}
