import { FreeCamera, Scene, Vector3 } from '@babylonjs/core';
import { GameConfig } from '../../game/GameConfig';
import { Keybinds } from '../../input/Keybinds';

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
 * ALL keyboard input comes from the Keybinds module — this class owns no
 * key listeners of its own (pointer lock is mouse-side and stays here).
 * Sensitivity/FOV come from SettingsSystem via applySettings(); movement
 * stats come from an optional PlayerStats provider (wired in task 7).
 */
export class PlayerController {
  readonly camera: FreeCamera;
  /** Eye position (world). The camera follows it. */
  readonly position = new Vector3(0, GameConfig.player.eyeHeight, 0);
  /** Shared input source — abilities (task 9) read the same instance. */
  readonly keybinds: Keybinds;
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

  constructor(
    canvas: HTMLCanvasElement,
    scene: Scene,
    spawn: Vector3,
    collisionCheck: (pos: Vector3) => Vector3
  ) {
    this.canvas = canvas;
    this.collisionCheck = collisionCheck;
    this.keybinds = new Keybinds();
    this.sensitivity = GameConfig.player.mouseSensitivity;
    this.position.copyFrom(spawn);

    this.camera = new FreeCamera('playerCamera', this.position.clone(), scene);
    this.camera.minZ = 0.05;
    this.camera.maxZ = 2000;
    this.camera.fov = 1.05;
    this.camera.attachControl(canvas, true);
    // We drive look + movement ourselves; drop Babylon's default inputs.
    const kb = this.camera.inputs.attached.keyboard;
    if (kb) this.camera.inputs.remove(kb);
    const mouse = this.camera.inputs.attached.mouse;
    if (mouse) this.camera.inputs.remove(mouse);

    canvas.addEventListener('click', this.onCanvasClick);
    document.addEventListener('pointerlockchange', this.onLockChange);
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

  /** Current eye height for crouch/slide state. */
  private eyeHeight(): number {
    const m = GameConfig.player;
    if (this.isSliding) return m.slide.eyeHeight;
    if (this.crouching) return m.crouch.eyeHeight;
    return GameConfig.player.eyeHeight;
  }

  /** Sensitivity/FOV from SettingsSystem (game calls on settings change). */
  applySettings(s: { mouseSensitivity: number; fov: number }): void {
    this.sensitivity = s.mouseSensitivity;
    this.camera.fov = s.fov;
  }

  setStatsProvider(p: (() => Record<string, number>) | undefined): void {
    this.statsProvider = p;
  }

  /** Small upward view kick when firing. */
  addRecoil(amount: number): void {
    this.pitch = Math.min(GameConfig.player.maxPitch, this.pitch + amount);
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

  update(dt: number): void {
    const cfg = GameConfig.player;
    const mv = cfg; // tuning values live directly on player (GameConfig)

    // --- desired direction from keybinds ---
    const desired = new Vector3();
    if (this.inputEnabled) {
      if (this.keybinds.isDown('forward')) desired.addInPlace(this.forwardFlat());
      if (this.keybinds.isDown('back')) desired.subtractInPlace(this.forwardFlat());
      if (this.keybinds.isDown('right')) desired.addInPlace(this.rightFlat());
      if (this.keybinds.isDown('left')) desired.subtractInPlace(this.rightFlat());
    }
    const hasInput = desired.lengthSquared() > 1e-6;
    if (hasInput) desired.normalize();

    const sprinting = this.inputEnabled && this.keybinds.isDown('sprint') && !this.crouching && !this.isSliding;
    const baseSpeed =
      (sprinting ? this.stat('sprintSpeed', cfg.sprintSpeed) : this.stat('walkSpeed', cfg.walkSpeed)) *
      (this.crouching ? mv.crouch.speedScale : 1);

    // --- crouch / slide resolution (contextual: crouch press while fast = slide)
    const crouchDown = this.inputEnabled && this.keybinds.isDown('crouch');
    const crouchPressed = this.inputEnabled && this.keybinds.pressed('crouch');
    const crouchToggle = this.keybinds.getBinding('crouch')?.mode === 'toggle';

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
    if (this.keybinds.pressed('jump') && this.crouching && !this.isSliding) {
      this.crouching = false;
    }

    // --- jump: buffer + coyote ---
    if (this.inputEnabled && this.keybinds.pressed('jump')) {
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

    // --- apply to camera ---
    this.camera.position.copyFrom(this.position);
    this.camera.setTarget(this.position.clone().add(this.forward));

    this.keybinds.endFrame();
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
    return Vector3.Cross(this.forwardFlat(), Vector3.Up()).normalize();
  }

  // ------------------------------------------------------------------ input

  private onCanvasClick = (): void => {
    // gated: while the creation screen (or console) is up, clicks must NOT
    // capture the pointer — the GUI needs a free mouse
    if (!this.isLocked && this.inputEnabled) this.canvas.requestPointerLock();
  };

  private onLockChange = (): void => {
    // Losing pointer lock (Esc) drops all held keys so nothing sticks.
    if (!this.isLocked) this.keybinds.clearHeld();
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
    document.removeEventListener('pointerlockchange', this.onLockChange);
    document.removeEventListener('mousemove', this.onMouseMove);
    this.keybinds.dispose();
    this.camera.dispose();
  }
}
