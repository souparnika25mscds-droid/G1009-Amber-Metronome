(() => {
  "use strict";

  // =========================================================================
  // CONSTANTS & GAME STATES
  // =========================================================================
  const LOGICAL_WIDTH = 1280;
  const LOGICAL_HEIGHT = 720;
  const SAVE_KEY = "g1009_amber_metronome_save_v1";

  const GAME_STATES = Object.freeze({
    MENU: "MENU",
    LEVEL_SELECT: "LEVEL_SELECT",
    INSTRUCTIONS: "INSTRUCTIONS",
    SETTINGS: "SETTINGS",
    PLAYING: "PLAYING",
    PAUSED: "PAUSED",
    LEVEL_COMPLETE: "LEVEL_COMPLETE",
    GAME_OVER: "GAME_OVER",
    VICTORY: "VICTORY"
  });

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rectsOverlap = (a, b) =>
    a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

  function formatTime(seconds) {
    const total = Math.max(0, Math.floor(seconds));
    const mins = String(Math.floor(total / 60)).padStart(2, "0");
    const secs = String(total % 60).padStart(2, "0");
    return `${mins}:${secs}`;
  }

  // =========================================================================
  // PROCEDURAL WEB AUDIO ENGINE (MUSIC + FULL SFX)
  // =========================================================================
  class SoundEngine {
    constructor() {
      this.enabled = true;
      this.musicEnabled = true;
      this.sfxEnabled = true;
      this.ctx = null;
      this.musicTimer = null;
      this.musicStep = 0;
    }

    ensureContext() {
      if (!this.enabled) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) this.ctx = new AudioCtx();
      }
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      if (this.musicEnabled && !this.musicTimer) {
        this.startMusicLoop();
      }
      return this.ctx;
    }

    startMusicLoop() {
      if (this.musicTimer) return;
      const scale = [220, 261.63, 293.66, 329.63, 392.0, 440];
      this.musicTimer = setInterval(() => {
        if (!this.enabled || !this.musicEnabled || !this.ctx || this.ctx.state !== "running") return;
        const note = scale[(this.musicStep * 2 + (this.musicStep % 3)) % scale.length];
        this.playTone({ freq: note, duration: 1.1, type: "sine", gain: 0.024, bypassSfxCheck: true });
        if (this.musicStep % 4 === 0) {
          this.playTone({ freq: 110, duration: 1.8, type: "triangle", gain: 0.022, bypassSfxCheck: true });
        }
        this.musicStep++;
      }, 1250);
    }

    playTone({ freq = 440, endFreq = null, duration = 0.14, type = "sine", gain = 0.11, bypassSfxCheck = false }) {
      if (!this.enabled) return;
      if (!bypassSfxCheck && !this.sfxEnabled) return;
      const ctx = this.ctx || this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
      }
      amp.gain.setValueAtTime(0.001, now);
      amp.gain.exponentialRampToValueAtTime(gain, now + 0.015);
      amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(amp);
      amp.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    tick(accent = false) {
      this.playTone({ freq: accent ? 760 : 520, endFreq: accent ? 480 : 340, duration: 0.055, type: "triangle", gain: accent ? 0.045 : 0.025 });
    }

    weightSlide() {
      this.playTone({ freq: 380, endFreq: 430, duration: 0.035, type: "sine", gain: 0.025 });
    }

    jump() {
      this.playTone({ freq: 240, endFreq: 490, duration: 0.14, type: "sine", gain: 0.09 });
    }

    crystal() {
      this.playTone({ freq: 660, endFreq: 990, duration: 0.2, type: "sine", gain: 0.11 });
      setTimeout(() => this.playTone({ freq: 990, endFreq: 1320, duration: 0.22, type: "triangle", gain: 0.08 }), 60);
    }

    syncSuccess() {
      this.playTone({ freq: 523.25, endFreq: 783.99, duration: 0.26, type: "triangle", gain: 0.12 });
    }

    syncFail() {
      this.playTone({ freq: 190, endFreq: 120, duration: 0.2, type: "sawtooth", gain: 0.085 });
    }

    waterRise() {
      this.playTone({ freq: 140, endFreq: 210, duration: 0.35, type: "sine", gain: 0.08 });
    }

    drip() {
      this.playTone({ freq: 580, endFreq: 290, duration: 0.09, type: "sine", gain: 0.05 });
    }

    warning() {
      this.playTone({ freq: 420, endFreq: 310, duration: 0.16, type: "triangle", gain: 0.07 });
    }

    splash() {
      this.playTone({ freq: 210, endFreq: 70, duration: 0.3, type: "sawtooth", gain: 0.08 });
    }

    hurt() {
      this.playTone({ freq: 170, endFreq: 65, duration: 0.28, type: "sawtooth", gain: 0.11 });
    }

    win() {
      [440, 554.37, 659.25, 880].forEach((n, idx) => {
        setTimeout(() => this.playTone({ freq: n, duration: 0.28, type: "triangle", gain: 0.1 }), idx * 80);
      });
    }
  }

  // =========================================================================
  // PARTICLE & FLOATING FEEDBACK SYSTEM
  // =========================================================================
  class ParticleSystem {
    constructor() {
      this.particles = [];
      this.rings = [];
      this.popups = [];
      this.ambientMotes = Array.from({ length: 58 }, () => ({
        x: Math.random() * LOGICAL_WIDTH,
        y: Math.random() * LOGICAL_HEIGHT,
        r: 1.2 + Math.random() * 2.5,
        vx: (Math.random() - 0.5) * 14,
        vy: -8 - Math.random() * 18,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.22 + Math.random() * 0.5
      }));
    }

    emit(x, y, count, options = {}) {
      const {
        color = "#ffd54f",
        speedMin = 35,
        speedMax = 150,
        lifeMin = 0.35,
        lifeMax = 0.85,
        sizeMin = 2,
        sizeMax = 4.5,
        gravity = 240,
        angleMin = 0,
        angleMax = Math.PI * 2
      } = options;

      for (let i = 0; i < count; i++) {
        const angle = lerp(angleMin, angleMax, Math.random());
        const speed = lerp(speedMin, speedMax, Math.random());
        const life = lerp(lifeMin, lifeMax, Math.random());
        this.particles.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size: lerp(sizeMin, sizeMax, Math.random()),
          color,
          gravity,
          life,
          maxLife: life
        });
      }
    }

    emitRing(x, y, maxRadius = 120, color = "rgba(255, 213, 79, 0.85)") {
      this.rings.push({ x, y, r: 10, maxRadius, color, life: 0.5, maxLife: 0.5 });
    }

    emitText(x, y, text, color = "#ffd54f") {
      this.popups.push({ x, y, text, color, life: 1.35, maxLife: 1.35 });
    }

    update(dt, time) {
      for (const mote of this.ambientMotes) {
        mote.x += (mote.vx + Math.sin(time * 0.8 + mote.phase) * 8) * dt;
        mote.y += mote.vy * dt;
        if (mote.y < -10) {
          mote.y = LOGICAL_HEIGHT + 10;
          mote.x = Math.random() * LOGICAL_WIDTH;
        }
        if (mote.x < -10) mote.x = LOGICAL_WIDTH + 10;
        if (mote.x > LOGICAL_WIDTH + 10) mote.x = -10;
      }

      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life -= dt;
        if (p.life <= 0) {
          this.particles.splice(i, 1);
          continue;
        }
        p.vy += p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }

      for (let i = this.rings.length - 1; i >= 0; i--) {
        const ring = this.rings[i];
        ring.life -= dt;
        if (ring.life <= 0) {
          this.rings.splice(i, 1);
          continue;
        }
        const t = 1 - ring.life / ring.maxLife;
        ring.r = lerp(10, ring.maxRadius, 1 - Math.pow(1 - t, 3));
      }

      for (let i = this.popups.length - 1; i >= 0; i--) {
        const pop = this.popups[i];
        pop.life -= dt;
        pop.y -= 24 * dt;
        if (pop.life <= 0) this.popups.splice(i, 1);
      }
    }

    drawAmbient(ctx, time) {
      ctx.save();
      for (const mote of this.ambientMotes) {
        const pulse = 0.65 + 0.35 * Math.sin(time * 2.1 + mote.phase);
        ctx.fillStyle = `rgba(255, 200, 92, ${mote.alpha * pulse})`;
        ctx.beginPath();
        ctx.arc(mote.x, mote.y, mote.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawEffects(ctx) {
      ctx.save();
      for (const p of this.particles) {
        ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const ring of this.rings) {
        ctx.globalAlpha = clamp(ring.life / ring.maxLife, 0, 1);
        ctx.strokeStyle = ring.color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(ring.x, ring.y, ring.r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.font = "bold 14px Segoe UI, sans-serif";
      ctx.textAlign = "center";
      for (const pop of this.popups) {
        ctx.globalAlpha = clamp(pop.life / pop.maxLife, 0, 1);
        ctx.fillStyle = "#090604";
        ctx.fillText(pop.text, pop.x + 1, pop.y + 1);
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, pop.x, pop.y);
      }
      ctx.restore();
    }
  }

  // =========================================================================
  // INTERACTIVE METRONOME NODE & SLIDING PENDULUM WEIGHTS
  // =========================================================================
  class MetronomeNode {
    constructor(config, index, toleranceOverride = null) {
      this.id = config.id;
      this.index = index;
      this.label = config.label || `N${index + 1}`;
      this.anchorX = config.anchorX;
      this.anchorY = config.anchorY;
      this.armHalfWidth = config.armHalfWidth || 78;
      this.pendulumLen = config.pendulumLen || 66;

      this.weightPos = config.initialWeight !== undefined ? config.initialWeight : 0.72;
      this.tolerance = toleranceOverride !== null ? toleranceOverride : (config.tolerance || 10);

      this.tempoList = config.tempoList || [config.targetBPM || 90];
      this.tempoIndex = 0;
      this.targetBPM = this.tempoList[0];
      this.shiftInterval = config.shiftInterval || 0;
      this.shiftTimer = this.shiftInterval;

      this.leverX = config.leverX !== undefined ? config.leverX : null;
      this.leverY = config.leverY !== undefined ? config.leverY : null;
      this.submerged = false;

      this.swingAngle = 0;
      this.swingPhase = Math.random() * Math.PI * 2;
      this.beatPhase = 0;
      this.synced = false;
      this.dragging = false;
      this.slideSoundCooldown = 0;
      this.rewardedForTempo = false;
    }

    getCurrentBPM() {
      const distFromCenter = Math.abs(this.weightPos);
      return Math.round(140 - distFromCenter * 92);
    }

    isWithinTolerance() {
      return Math.abs(this.getCurrentBPM() - this.targetBPM) <= this.tolerance;
    }

    getWeightScreenPos() {
      return {
        x: this.anchorX + this.weightPos * this.armHalfWidth,
        y: this.anchorY
      };
    }

    slideWeight(delta, sound) {
      if (this.submerged) return false;
      this.weightPos = clamp(this.weightPos + delta, -1, 1);
      if (this.slideSoundCooldown <= 0 && sound) {
        sound.weightSlide();
        this.slideSoundCooldown = 0.09;
      }
      if (this.synced && !this.isWithinTolerance()) this.synced = false;
      return true;
    }

    moveTowardCenter(amount, sound) {
      if (this.submerged) return false;
      if (Math.abs(this.weightPos) <= amount) this.weightPos = 0;
      else this.weightPos -= Math.sign(this.weightPos) * amount;
      if (this.slideSoundCooldown <= 0 && sound) {
        sound.weightSlide();
        this.slideSoundCooldown = 0.09;
      }
      if (this.synced && !this.isWithinTolerance()) this.synced = false;
      return true;
    }

    setWeightFromMouseX(mouseX) {
      if (this.submerged) return false;
      const rel = (mouseX - this.anchorX) / this.armHalfWidth;
      this.weightPos = clamp(rel, -1, 1);
      if (this.synced && !this.isWithinTolerance()) this.synced = false;
      return true;
    }

    confirmRhythm(sound, particles, onScore) {
      if (this.submerged) {
        sound.syncFail();
        particles.emitText(this.anchorX, this.anchorY - 36, "LEVER SUBMERGED!", "#ff6b4a");
        return false;
      }
      if (this.isWithinTolerance()) {
        this.synced = true;
        sound.syncSuccess();
        particles.emitRing(this.anchorX, this.anchorY, 95, "rgba(255, 224, 130, 0.9)");
        if (!this.rewardedForTempo && onScore) {
          this.rewardedForTempo = true;
          onScore(150);
          particles.emitText(this.anchorX, this.anchorY - 36, `${this.label} MATCHED! +150`, "#ffd54f");
        } else {
          particles.emitText(this.anchorX, this.anchorY - 36, `${this.label} RHYTHM MATCHED!`, "#ffd54f");
        }
        return true;
      }
      this.synced = false;
      sound.syncFail();
      const diff = this.getCurrentBPM() < this.targetBPM ? "MOVE TOWARD CENTER [S]" : "SLIDE OUTWARD [Q/E]";
      particles.emitText(this.anchorX, this.anchorY - 36, `OFF-BEAT: ${diff}`, "#ff6b4a");
      return false;
    }

    update(dt, waters, time, particles, sound) {
      if (this.slideSoundCooldown > 0) this.slideSoundCooldown -= dt;

      this.submerged = false;
      if (this.leverX !== null && this.leverY !== null) {
        for (const w of waters) {
          const surface = w.getSurfaceY(this.leverX, time);
          if (this.leverX >= w.x && this.leverX <= w.x + w.w && this.leverY >= surface + 4) {
            this.submerged = true;
            break;
          }
        }
      }

      if (this.shiftInterval > 0 && this.tempoList.length > 1) {
        this.shiftTimer -= dt;
        if (this.shiftTimer <= 0) {
          this.shiftTimer = this.shiftInterval;
          this.tempoIndex = (this.tempoIndex + 1) % this.tempoList.length;
          this.targetBPM = this.tempoList[this.tempoIndex];
          this.rewardedForTempo = false;
          if (!this.isWithinTolerance()) {
            this.synced = false;
            sound.warning();
            particles.emitText(this.anchorX, this.anchorY - 40, `${this.label} TEMPO SHIFTED!`, "#ffb74d");
          }
        }
      }

      const hz = this.getCurrentBPM() / 60;
      this.swingPhase += dt * hz * Math.PI;
      this.swingAngle = Math.sin(this.swingPhase) * 0.45;
      this.beatPhase = (this.beatPhase + dt * hz) % 1;
    }

    draw(ctx, isActive) {
      const bpm = this.getCurrentBPM();
      const inRange = this.isWithinTolerance();
      const wPos = this.getWeightScreenPos();

      ctx.save();
      if (this.leverX !== null && this.leverY !== null) {
        ctx.strokeStyle = this.submerged ? "#4dd0e1" : "#c7892b";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(this.leverX, this.leverY);
        ctx.lineTo(this.leverX + (this.synced ? 12 : -12), this.leverY - 26);
        ctx.stroke();

        ctx.fillStyle = this.submerged ? "#26c6da" : this.synced ? "#ffd54f" : "#ff8f00";
        ctx.beginPath();
        ctx.arc(this.leverX + (this.synced ? 12 : -12), this.leverY - 26, 6, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = this.submerged ? "#80deea" : "#cbb38b";
        ctx.font = "bold 10px Segoe UI, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(this.submerged ? "SUBMERGED" : `${this.label} LEVER`, this.leverX, this.leverY + 14);
      }

      const panelW = this.armHalfWidth * 2 + 44;
      const panelH = 104;
      ctx.fillStyle = isActive ? "rgba(38, 22, 10, 0.92)" : "rgba(22, 14, 7, 0.8)";
      ctx.strokeStyle = this.synced ? "#ffd54f" : isActive ? "#ffb74d" : "rgba(255, 183, 77, 0.28)";
      ctx.lineWidth = isActive ? 2.2 : 1.4;
      ctx.beginPath();
      ctx.roundRect(this.anchorX - panelW / 2, this.anchorY - 34, panelW, panelH, 10);
      ctx.fill();
      ctx.stroke();

      const bobX = this.anchorX + Math.sin(this.swingAngle) * this.pendulumLen;
      const bobY = this.anchorY + Math.cos(this.swingAngle) * this.pendulumLen;
      ctx.strokeStyle = this.synced ? "#ffe082" : "#9c6d38";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(this.anchorX, this.anchorY);
      ctx.lineTo(bobX, bobY);
      ctx.stroke();

      ctx.fillStyle = this.synced ? "#ffd54f" : "#ff8f00";
      ctx.beginPath();
      ctx.arc(bobX, bobY, 8, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = "rgba(255, 193, 7, 0.45)";
      ctx.lineWidth = 5;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(this.anchorX - this.armHalfWidth, this.anchorY);
      ctx.lineTo(this.anchorX + this.armHalfWidth, this.anchorY);
      ctx.stroke();

      const targetDist = clamp((140 - this.targetBPM) / 92, 0, 1);
      for (const side of [-1, 1]) {
        const tx = this.anchorX + side * targetDist * this.armHalfWidth;
        ctx.fillStyle = inRange ? "rgba(129, 236, 134, 0.75)" : "rgba(255, 213, 79, 0.55)";
        ctx.fillRect(tx - 4, this.anchorY - 9, 8, 18);
      }

      ctx.fillStyle = "#fff3e0";
      ctx.beginPath();
      ctx.arc(this.anchorX, this.anchorY, 4, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = this.submerged ? "#4dd0e1" : inRange ? "#ffe082" : "#ff9800";
      ctx.strokeStyle = "#fff8e1";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(wPos.x - 11, wPos.y - 12, 22, 24, 5);
      ctx.fill();
      ctx.stroke();

      const beatPulse = this.beatPhase < 0.22 ? 1 : 0.35;
      ctx.fillStyle = this.synced ? `rgba(129, 236, 134, ${beatPulse})` : `rgba(255, 138, 101, ${beatPulse})`;
      ctx.beginPath();
      ctx.arc(this.anchorX - panelW / 2 + 14, this.anchorY - 19, 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#fff4df";
      ctx.font = "bold 11px Segoe UI, sans-serif";
      ctx.textAlign = "center";
      const shiftHint = this.shiftInterval > 0 ? ` (${Math.ceil(this.shiftTimer)}s)` : "";
      ctx.fillText(`${this.label}: ${bpm}/${this.targetBPM} BPM${shiftHint}`, this.anchorX + 6, this.anchorY - 16);

      ctx.fillStyle = this.submerged ? "#80deea" : this.synced ? "#81ec86" : inRange ? "#ffd54f" : "#ff8a65";
      ctx.font = "bold 10px Segoe UI, sans-serif";
      ctx.fillText(this.submerged ? "SUBMERGED" : this.synced ? "SYNCED" : inRange ? "PRESS SPACE" : "ADJUST", this.anchorX, this.anchorY + 26);

      ctx.restore();
    }
  }

  // =========================================================================
  // REUSABLE GAMEPLAY CLASSES (Platform, Pendulum, Weight, Water, Obstacle)
  // =========================================================================
  class Platform {
    constructor(config) {
      this.x = config.x;
      this.y = config.y;
      this.w = config.w;
      this.h = config.h;
      this.type = config.type || "stone";
      this.nodeId = config.nodeId || null;
      this.baseX = this.x;
      this.baseY = this.y;
      this.dx = 0;
      this.dy = 0;

      this.moveX = config.moveX || 0;
      this.moveY = config.moveY || 0;
      this.speed = config.speed || 1.2;
      this.phase = config.phase || 0;

      this.stable = true;
      this.jitterX = 0;
      this.crossed = false;
    }

    update(dt, time, nodeMap) {
      const prevX = this.x;
      const prevY = this.y;

      const linkedNode = this.nodeId ? nodeMap.get(this.nodeId) : null;
      this.stable = linkedNode ? linkedNode.synced : true;

      if (this.type === "moving") {
        const effSpeed = this.stable ? this.speed : this.speed * 1.45;
        const s = Math.sin(time * effSpeed + this.phase);
        this.x = this.baseX + s * this.moveX;
        this.y = this.baseY + s * this.moveY;
      }

      this.jitterX = this.stable ? 0 : Math.sin(time * 42) * 3;
      this.dx = this.x - prevX;
      this.dy = this.y - prevY;
    }

    isSolid() {
      return this.stable;
    }

    draw(ctx, time) {
      ctx.save();
      const drawX = this.x + this.jitterX;

      if (this.nodeId && !this.stable) {
        ctx.globalAlpha = 0.48 + 0.2 * Math.sin(time * 12);
        ctx.fillStyle = "rgba(180, 52, 24, 0.55)";
        ctx.strokeStyle = "#ff6b4a";
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.roundRect(drawX, this.y, this.w, this.h, 5);
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = "#ffab91";
        ctx.font = "bold 10px Segoe UI, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(`UNSTABLE (${this.nodeId})`, drawX + this.w / 2, this.y - 6);
        ctx.restore();
        return;
      }

      if (this.type === "fossil_tree") {
        const grad = ctx.createLinearGradient(drawX, this.y, drawX, this.y + this.h);
        grad.addColorStop(0, "#5e391b");
        grad.addColorStop(0.5, "#3d220e");
        grad.addColorStop(1, "#221206");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.roundRect(drawX, this.y, this.w, this.h, 8);
        ctx.fill();
        ctx.strokeStyle = "rgba(255, 183, 77, 0.42)";
        ctx.lineWidth = 1.6;
        ctx.stroke();
      } else if (this.type === "moving") {
        const grad = ctx.createLinearGradient(drawX, this.y, drawX, this.y + this.h);
        grad.addColorStop(0, "#c88828");
        grad.addColorStop(0.5, "#744812");
        grad.addColorStop(1, "#3b2207");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.roundRect(drawX, this.y, this.w, this.h, 5);
        ctx.fill();
        ctx.strokeStyle = this.nodeId ? "#81ec86" : "#ffd54f";
        ctx.lineWidth = 2;
        ctx.stroke();

        if (this.nodeId) {
          ctx.fillStyle = "#b9f6ca";
          ctx.font = "bold 10px Segoe UI, sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(`${this.nodeId} ALIGNED`, drawX + this.w / 2, this.y - 6);
        }
      } else {
        const grad = ctx.createLinearGradient(drawX, this.y, drawX, this.y + this.h);
        grad.addColorStop(0, "#3a291c");
        grad.addColorStop(0.35, "#241911");
        grad.addColorStop(1, "#120c07");
        ctx.fillStyle = grad;
        ctx.fillRect(drawX, this.y, this.w, this.h);
        ctx.fillStyle = "rgba(255, 179, 71, 0.32)";
        ctx.fillRect(drawX, this.y, this.w, 3);
      }
      ctx.restore();
    }
  }

  class Pendulum {
    constructor(config) {
      this.pivotX = config.pivotX;
      this.pivotY = config.pivotY;
      this.length = config.length || 160;
      this.maxAngle = config.maxAngle || 0.55;
      this.speed = config.speed || 1.6;
      this.phase = config.phase || 0;
      this.radius = config.radius || 18;
      this.angle = 0;
      this.bobX = this.pivotX;
      this.bobY = this.pivotY + this.length;
    }

    update(time) {
      this.angle = Math.sin(time * this.speed + this.phase) * this.maxAngle;
      this.bobX = this.pivotX + Math.sin(this.angle) * this.length;
      this.bobY = this.pivotY + Math.cos(this.angle) * this.length;
    }

    draw(ctx) {
      ctx.save();
      ctx.strokeStyle = "#c7892b";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(this.pivotX, this.pivotY);
      ctx.lineTo(this.bobX, this.bobY);
      ctx.stroke();

      ctx.fillStyle = "#ff6f00";
      ctx.strokeStyle = "#ffe082";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(this.bobX, this.bobY, this.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  class Weight {
    constructor(x, y, label = "W") {
      this.x = x;
      this.y = y;
      this.w = 24;
      this.h = 24;
      this.label = label;
    }
  }

  class Water {
    constructor(config) {
      this.x = config.x;
      this.initialY = config.y;
      this.y = config.y;
      this.w = config.w;
      this.h = config.h;
      this.riseInterval = config.riseInterval || 0;
      this.riseAmount = config.riseAmount || 0;
      this.minY = config.minY || config.y - 120;
      this.dangerY = config.dangerY || null;
      this.tideAmp = config.tideAmp || 0;
      this.tideSpeed = config.tideSpeed || 0.9;
      this.riseTimer = this.riseInterval;
      this.bubbles = Array.from({ length: Math.max(8, Math.floor(this.w / 65)) }, () => ({
        x: this.x + Math.random() * this.w,
        y: this.y + Math.random() * this.h,
        r: 1.5 + Math.random() * 2.5,
        speed: 18 + Math.random() * 24
      }));
    }

    getLevelPercent() {
      const span = Math.max(1, this.initialY - this.minY);
      return clamp(Math.round(((this.initialY - this.y) / span) * 100), 10, 100);
    }

    update(dt, particles, sound) {
      if (this.riseInterval > 0 && this.riseAmount > 0 && this.y > this.minY) {
        this.riseTimer -= dt;
        if (this.riseTimer <= 0) {
          this.riseTimer = this.riseInterval;
          this.y = Math.max(this.minY, this.y - this.riseAmount);
          this.h += this.riseAmount;
          sound.waterRise();
          particles.emitText(LOGICAL_WIDTH / 2, this.y - 18, "WATER LEVEL RISING!", "#4dd0e1");
          particles.emit(this.x + this.w * 0.5, this.y, 12, { color: "#80deea", angleMin: Math.PI, angleMax: Math.PI * 2 });
        }
      }

      for (const b of this.bubbles) {
        b.y -= b.speed * dt;
        if (b.y < this.y + 8) {
          b.y = this.y + this.h - 4;
          b.x = this.x + Math.random() * this.w;
        }
      }
    }

    getSurfaceY(px, time) {
      const tide = this.tideAmp ? Math.sin(time * this.tideSpeed) * this.tideAmp : 0;
      return this.y + tide + Math.sin(px * 0.035 + time * 2.8) * 4;
    }

    containsPlayer(player, time) {
      const cx = player.x + player.w / 2;
      if (cx < this.x || cx > this.x + this.w) return false;
      return player.y + player.h > this.getSurfaceY(cx, time) + 12;
    }

    draw(ctx, time) {
      ctx.save();
      const bottomY = this.y + this.h + 20;
      ctx.beginPath();
      ctx.moveTo(this.x, bottomY);
      for (let wx = this.x; wx <= this.x + this.w; wx += 14) {
        ctx.lineTo(wx, this.getSurfaceY(wx, time));
      }
      ctx.lineTo(this.x + this.w, bottomY);
      ctx.closePath();

      const grad = ctx.createLinearGradient(0, this.y, 0, bottomY);
      grad.addColorStop(0, "rgba(54, 184, 196, 0.56)");
      grad.addColorStop(0.35, "rgba(22, 92, 108, 0.72)");
      grad.addColorStop(1, "rgba(7, 26, 36, 0.92)");
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.beginPath();
      for (let wx = this.x; wx <= this.x + this.w; wx += 12) {
        const wy = this.getSurfaceY(wx, time);
        if (wx === this.x) ctx.moveTo(wx, wy);
        else ctx.lineTo(wx, wy);
      }
      ctx.strokeStyle = "rgba(178, 245, 234, 0.85)";
      ctx.lineWidth = 2.2;
      ctx.stroke();

      ctx.fillStyle = "rgba(205, 250, 255, 0.42)";
      for (const b of this.bubbles) {
        if (b.y > this.y + 6) {
          ctx.beginPath();
          ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  class Obstacle {
    constructor(config) {
      this.x = config.x;
      this.y = config.y;
      this.w = config.w || 20;
      this.h = config.h || 24;
      this.type = config.type || "drip";
      this.originY = config.y;
      this.targetY = config.targetY || 560;
      this.speed = config.speed || 220;
      this.delay = config.delay || 0;
      this.timer = this.delay;
      this.warningActive = false;

      this.hardened = false;
      this.hardeningProgress = 0;
      this.hardenTimer = 0;
    }

    update(dt, sound, particles) {
      if (this.type === "drip" || this.type === "hardening_drip") {
        if (this.hardened) {
          this.hardeningProgress = Math.min(1, this.hardeningProgress + dt * 1.4);
          this.hardenTimer -= dt;
          if (this.hardenTimer <= 0) {
            this.hardened = false;
            this.hardeningProgress = 0;
            this.y = this.originY;
            this.w = 18;
            this.h = 24;
            this.timer = 1.0;
          }
          return;
        }
        this.timer -= dt;
        this.warningActive = this.timer < 0.55;
        if (this.timer <= 0) {
          if (this.y === this.originY) sound.drip();
          this.y += this.speed * dt;
          if (this.y >= this.targetY) {
            if (this.type === "hardening_drip") {
              this.hardened = true;
              this.hardeningProgress = 0.15;
              this.hardenTimer = 3.2;
              this.y = this.targetY - 16;
              this.w = 34;
              this.h = 18;
              sound.warning();
              particles.emit(this.x + 17, this.targetY, 10, { color: "#ffb300" });
            } else {
              this.y = this.originY;
              this.timer = 0.9;
            }
          }
        }
      }
    }

    isSolidObstacle() {
      return this.hardened && this.hardeningProgress >= 0.65;
    }

    getHitbox() {
      return { x: this.x + 3, y: this.y + 3, w: this.w - 6, h: this.h - 4 };
    }

    draw(ctx, time) {
      ctx.save();
      if (this.warningActive && !this.hardened) {
        // Ceiling & floor warning indicator
        const pulse = 0.45 + 0.45 * Math.sin(time * 16);
        ctx.strokeStyle = `rgba(255, 112, 67, ${pulse})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(this.x + 9, this.originY + 8, 12, 0, Math.PI * 2);
        ctx.stroke();

        ctx.setLineDash([4, 6]);
        ctx.beginPath();
        ctx.moveTo(this.x + 9, this.originY + 20);
        ctx.lineTo(this.x + 9, this.targetY);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (this.hardened) {
        const scale = 0.45 + 0.55 * this.hardeningProgress;
        const hNow = this.h * scale;
        const yNow = this.y + (this.h - hNow);
        ctx.fillStyle = this.hardeningProgress > 0.65 ? "#ff6f00" : "#ffb300";
        ctx.strokeStyle = "#fff8e1";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(this.x, yNow + hNow);
        ctx.lineTo(this.x + 8, yNow);
        ctx.lineTo(this.x + this.w / 2, yNow + 4);
        ctx.lineTo(this.x + this.w - 8, yNow);
        ctx.lineTo(this.x + this.w, yNow + hNow);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        const glow = 0.65 + 0.35 * Math.sin(time * 7);
        ctx.fillStyle = `rgba(255, 165, 0, ${glow})`;
        ctx.beginPath();
        ctx.moveTo(this.x + this.w / 2, this.y);
        ctx.quadraticCurveTo(this.x + this.w, this.y + this.h * 0.7, this.x + this.w / 2, this.y + this.h);
        ctx.quadraticCurveTo(this.x, this.y + this.h * 0.7, this.x + this.w / 2, this.y);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  class Crystal {
    constructor(x, y) {
      this.x = x;
      this.y = y;
      this.w = 24;
      this.h = 30;
      this.collected = false;
      this.phase = Math.random() * Math.PI * 2;
    }

    draw(ctx, time) {
      if (this.collected) return;
      const bob = Math.sin(time * 3.2 + this.phase) * 5;
      const cx = this.x + this.w / 2;
      const cy = this.y + this.h / 2 + bob;

      ctx.save();
      const aura = ctx.createRadialGradient(cx, cy, 2, cx, cy, 28);
      aura.addColorStop(0, "rgba(255, 224, 130, 0.6)");
      aura.addColorStop(1, "rgba(255, 145, 0, 0)");
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(cx, cy, 28, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#ffb300";
      ctx.strokeStyle = "#fff8e1";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 14);
      ctx.lineTo(cx + 10, cy - 2);
      ctx.lineTo(cx + 6, cy + 14);
      ctx.lineTo(cx - 6, cy + 14);
      ctx.lineTo(cx - 10, cy - 2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  class MetronomeGoal {
    constructor(x, y) {
      this.x = x;
      this.y = y;
      this.w = 54;
      this.h = 74;
    }

    draw(ctx, time, unlocked) {
      const cx = this.x + this.w / 2;
      ctx.save();
      if (unlocked) {
        const aura = ctx.createRadialGradient(cx, this.y + 37, 6, cx, this.y + 37, 56);
        aura.addColorStop(0, "rgba(255, 241, 150, 0.78)");
        aura.addColorStop(1, "rgba(255, 111, 0, 0)");
        ctx.fillStyle = aura;
        ctx.beginPath();
        ctx.arc(cx, this.y + 37, 56, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = "#261508";
      ctx.strokeStyle = unlocked ? "#ffe082" : "#7a5329";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(this.x + 4, this.y + this.h);
      ctx.lineTo(this.x + 15, this.y + 6);
      ctx.lineTo(this.x + this.w - 15, this.y + 6);
      ctx.lineTo(this.x + this.w - 4, this.y + this.h);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      const swing = Math.sin(time * (unlocked ? 4.2 : 1.5)) * (unlocked ? 0.55 : 0.18);
      const nx = cx + Math.sin(swing) * 34;
      const ny = this.y + this.h - 14 - Math.cos(swing) * 34;
      ctx.strokeStyle = unlocked ? "#fff8e1" : "#9c6d38";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(cx, this.y + this.h - 14);
      ctx.lineTo(nx, ny);
      ctx.stroke();
      ctx.restore();
    }
  }

  class Player {
    constructor(x, y) {
      this.spawnX = x;
      this.spawnY = y;
      this.x = x;
      this.y = y;
      this.w = 26;
      this.h = 40;
      this.vx = 0;
      this.vy = 0;
      this.facing = 1;
      this.onGround = false;
      this.coyoteTimer = 0;
      this.jumpBuffer = 0;
      this.walkCycle = 0;
      this.ridingBody = null;
      this.invulnTimer = 0;
    }

    respawn() {
      this.x = this.spawnX;
      this.y = this.spawnY;
      this.vx = 0;
      this.vy = 0;
      this.invulnTimer = 1.4;
    }

    queueJump() {
      this.jumpBuffer = 0.14;
    }

    update(dt, input, platforms, sound, particles, onPlatformCross) {
      if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);

      const moveDir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      const maxSpeed = 290;
      const accel = this.onGround ? 2100 : 1400;
      const friction = this.onGround ? 1900 : 320;

      if (moveDir !== 0) {
        this.facing = moveDir;
        this.vx += moveDir * accel * dt;
        this.vx = clamp(this.vx, -maxSpeed, maxSpeed);
      } else {
        if (Math.abs(this.vx) <= friction * dt) this.vx = 0;
        else this.vx -= Math.sign(this.vx) * friction * dt;
      }

      if (this.onGround) this.coyoteTimer = 0.11;
      else this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);

      if (this.jumpBuffer > 0) this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);

      if (this.jumpBuffer > 0 && this.coyoteTimer > 0) {
        this.vy = -605;
        this.onGround = false;
        this.coyoteTimer = 0;
        this.jumpBuffer = 0;
        sound.jump();
        particles.emit(this.x + this.w / 2, this.y + this.h, 8, {
          color: "#ffd54f",
          speedMin: 25,
          speedMax: 90,
          angleMin: Math.PI,
          angleMax: Math.PI * 2,
          gravity: 160
        });
      }

      if (this.onGround && this.ridingBody) {
        this.x += this.ridingBody.dx;
        this.y += this.ridingBody.dy;
      }

      this.vy = Math.min(820, this.vy + 1450 * dt);
      this.x = clamp(this.x + this.vx * dt, 8, LOGICAL_WIDTH - this.w - 8);

      for (const p of platforms) {
        if (!p.isSolid()) continue;
        if (rectsOverlap(this, p)) {
          if (this.vx > 0) this.x = p.x - this.w;
          else if (this.vx < 0) this.x = p.x + p.w;
          this.vx = 0;
        }
      }

      const prevBottom = this.y + this.h;
      this.y += this.vy * dt;
      this.onGround = false;
      this.ridingBody = null;

      for (const p of platforms) {
        if (!p.isSolid()) continue;
        if (rectsOverlap(this, p)) {
          if (this.vy >= 0 && prevBottom <= p.y + 18) {
            this.y = p.y - this.h;
            this.vy = 0;
            this.onGround = true;
            this.ridingBody = p;
            if (p.type === "moving" && !p.crossed && onPlatformCross) {
              p.crossed = true;
              onPlatformCross(p);
            }
          } else if (this.vy < 0) {
            this.y = p.y + p.h;
            this.vy = 0;
          }
        }
      }

      if (this.onGround && Math.abs(this.vx) > 20) this.walkCycle += dt * 12;
      else this.walkCycle = 0;
    }

    draw(ctx, time) {
      if (this.invulnTimer > 0 && Math.floor(time * 16) % 2 === 0) return;
      const cx = this.x + this.w / 2;
      const cy = this.y + this.h / 2;

      ctx.save();
      const aura = ctx.createRadialGradient(cx, cy - 4, 4, cx, cy, 88);
      aura.addColorStop(0, "rgba(255, 213, 79, 0.24)");
      aura.addColorStop(1, "rgba(255, 145, 0, 0)");
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(cx, cy, 88, 0, Math.PI * 2);
      ctx.fill();

      const scarfWave = Math.sin(time * 8 + this.walkCycle) * 4;
      ctx.fillStyle = "#d96b16";
      ctx.beginPath();
      ctx.moveTo(cx, this.y + 14);
      ctx.lineTo(cx - this.facing * 16, this.y + 22 + scarfWave);
      ctx.lineTo(cx - this.facing * 12, this.y + 30 + scarfWave * 0.5);
      ctx.closePath();
      ctx.fill();

      const legSwing = this.onGround ? Math.sin(this.walkCycle) * 4 : 3;
      ctx.strokeStyle = "#3a2210";
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(cx - 4, this.y + 29);
      ctx.lineTo(cx - 4 - legSwing, this.y + this.h - 1);
      ctx.moveTo(cx + 4, this.y + 29);
      ctx.lineTo(cx + 4 + legSwing, this.y + this.h - 1);
      ctx.stroke();

      ctx.fillStyle = "#5b3719";
      ctx.strokeStyle = "#ffd54f";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(this.x + 4, this.y + 12, this.w - 8, 19, 5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#2b180b";
      ctx.beginPath();
      ctx.arc(cx, this.y + 9, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#ffb300";
      ctx.stroke();

      ctx.fillStyle = "#fff59d";
      ctx.beginPath();
      ctx.arc(cx + this.facing * 3.5, this.y + 9, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // =========================================================================
  // DETAILED CAVERN BACKGROUND RENDERER (FOSSIL INSECTS + RESIN STRUCTURES)
  // =========================================================================
  class CavernBackground {
    constructor() {
      this.stalactites = Array.from({ length: 18 }, (_, i) => ({
        x: i * 76 + ((i % 3) * 14),
        w: 24 + (i % 4) * 12,
        h: 44 + (i % 5) * 24
      }));
      this.bgGears = [
        { x: 200, y: 195, r: 84, teeth: 14, speed: 0.16 },
        { x: 1060, y: 185, r: 94, teeth: 16, speed: -0.14 }
      ];
      this.insects = [
        { x: 130, y: 380, scale: 1.0, angle: -0.2 },
        { x: 650, y: 240, scale: 0.85, angle: 0.15 },
        { x: 1140, y: 360, scale: 1.05, angle: 0.25 }
      ];
    }

    draw(ctx, time) {
      const bg = ctx.createLinearGradient(0, 0, 0, LOGICAL_HEIGHT);
      bg.addColorStop(0, "#0b0704");
      bg.addColorStop(0.55, "#191008");
      bg.addColorStop(1, "#0d0805");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

      const centerGlow = ctx.createRadialGradient(640, 320, 40, 640, 340, 580);
      centerGlow.addColorStop(0, "rgba(255, 152, 0, 0.15)");
      centerGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = centerGlow;
      ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

      // Golden resin structures / fossilized tree silhouettes
      ctx.save();
      ctx.fillStyle = "rgba(42, 24, 10, 0.72)";
      for (const tx of [145, 640, 1135]) {
        ctx.beginPath();
        ctx.moveTo(tx - 60, LOGICAL_HEIGHT);
        ctx.quadraticCurveTo(tx - 24, 420, tx - 16, 150);
        ctx.lineTo(tx + 16, 150);
        ctx.quadraticCurveTo(tx + 24, 420, tx + 60, LOGICAL_HEIGHT);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // Background ancient clockwork gears
      ctx.save();
      for (const g of this.bgGears) {
        ctx.save();
        ctx.translate(g.x, g.y);
        ctx.rotate(time * g.speed);
        ctx.strokeStyle = "rgba(255, 179, 71, 0.14)";
        ctx.fillStyle = "rgba(74, 42, 14, 0.24)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i < g.teeth * 2; i++) {
          const rad = i % 2 === 0 ? g.r : g.r - 10;
          const a = (i / (g.teeth * 2)) * Math.PI * 2;
          if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
          else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();

      // Glowing fossilized insects in amber inclusions
      ctx.save();
      for (const f of this.insects) {
        ctx.save();
        ctx.translate(f.x, f.y);
        ctx.rotate(f.angle);
        ctx.scale(f.scale, f.scale);
        const resin = ctx.createRadialGradient(-6, -6, 4, 0, 0, 34);
        resin.addColorStop(0, "rgba(255, 224, 130, 0.3)");
        resin.addColorStop(0.7, "rgba(255, 145, 0, 0.16)");
        resin.addColorStop(1, "rgba(90, 35, 0, 0.08)");
        ctx.fillStyle = resin;
        ctx.beginPath();
        ctx.ellipse(0, 0, 30, 22, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "rgba(255, 193, 7, 0.24)";
        ctx.stroke();

        ctx.fillStyle = "rgba(32, 14, 4, 0.72)";
        ctx.beginPath();
        ctx.ellipse(0, 2, 4, 9, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(-9, -3, 8, 2.5, -0.35, 0, Math.PI * 2);
        ctx.ellipse(9, -3, 8, 2.5, 0.35, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();

      // Stalactites
      ctx.save();
      ctx.fillStyle = "#140c06";
      for (const s of this.stalactites) {
        ctx.beginPath();
        ctx.moveTo(s.x, 0);
        ctx.lineTo(s.x + s.w / 2, s.h);
        ctx.lineTo(s.x + s.w, 0);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // =========================================================================
  // FIVE UNIQUE PLAYABLE LEVELS
  // =========================================================================
  const LEVEL_DATA = [
    {
      name: "1. Amber Awakening",
      subtitle: "Slide pendulum weights (Q/E/S or Mouse) & press Space to align slow platforms.",
      lives: 5,
      timeLimit: 0,
      spawn: { x: 56, y: 540 },
      goal: { x: 1165, y: 316 },
      nodes: [
        { id: "N1", label: "Node 1", anchorX: 340, anchorY: 135, targetBPM: 85, initialWeight: 0.9, tolerance: 12 },
        { id: "N2", label: "Node 2", anchorX: 860, anchorY: 135, targetBPM: 112, initialWeight: -0.85, tolerance: 12 }
      ],
      platforms: [
        { x: 0, y: 600, w: 270, h: 120, type: "stone" },
        { x: 320, y: 550, w: 170, h: 24, type: "moving", moveX: 45, speed: 0.9, nodeId: "N1" },
        { x: 560, y: 500, w: 170, h: 24, type: "fossil_tree" },
        { x: 785, y: 445, w: 170, h: 24, type: "moving", moveX: 40, speed: 1.0, nodeId: "N2" },
        { x: 1070, y: 390, w: 210, h: 330, type: "stone" }
      ],
      pendulums: [],
      waters: [{ x: 270, y: 672, w: 800, h: 48 }],
      obstacles: [],
      crystals: [
        { x: 390, y: 495 },
        { x: 632, y: 445 },
        { x: 860, y: 390 }
      ]
    },
    {
      name: "2. Fossil Rhythm",
      subtitle: "Water rises every 10s! Match both nodes before the lower lever submerges.",
      lives: 5,
      timeLimit: 0,
      spawn: { x: 56, y: 520 },
      goal: { x: 1165, y: 216 },
      nodes: [
        { id: "N1", label: "Node 1", anchorX: 330, anchorY: 130, targetBPM: 96, initialWeight: 0.92, leverX: 195, leverY: 580 },
        { id: "N2", label: "Node 2", anchorX: 880, anchorY: 130, targetBPM: 124, initialWeight: -0.88 }
      ],
      platforms: [
        { x: 0, y: 580, w: 260, h: 140, type: "stone" },
        { x: 320, y: 515, w: 150, h: 24, type: "moving", moveX: 50, speed: 1.15, nodeId: "N1" },
        { x: 560, y: 450, w: 160, h: 24, type: "fossil_tree" },
        { x: 780, y: 380, w: 150, h: 24, type: "moving", moveX: 55, speed: 1.7, nodeId: "N2" },
        { x: 1060, y: 290, w: 220, h: 430, type: "stone" }
      ],
      pendulums: [],
      waters: [{ x: 260, y: 650, w: 800, h: 70, riseInterval: 10, riseAmount: 22, minY: 540 }],
      obstacles: [
        { x: 630, y: 60, w: 18, h: 24, type: "drip", targetY: 450, speed: 190, delay: 0.4 }
      ],
      crystals: [
        { x: 382, y: 460 },
        { x: 628, y: 395 },
        { x: 845, y: 325 }
      ]
    },
    {
      name: "3. Submerged Mechanism",
      subtitle: "Three-node metronome with shifting tempos and rising/falling paths.",
      lives: 4,
      timeLimit: 0,
      spawn: { x: 48, y: 530 },
      goal: { x: 1170, y: 176 },
      nodes: [
        { id: "N1", label: "N1", anchorX: 230, anchorY: 120, tempoList: [88, 114], shiftInterval: 14, initialWeight: 0.85 },
        { id: "N2", label: "N2", anchorX: 640, anchorY: 120, tempoList: [108, 76], shiftInterval: 14, initialWeight: -0.82 },
        { id: "N3", label: "N3", anchorX: 1030, anchorY: 120, tempoList: [126, 94], shiftInterval: 14, initialWeight: 0.88 }
      ],
      platforms: [
        { x: 0, y: 590, w: 210, h: 130, type: "stone" },
        { x: 255, y: 500, w: 140, h: 22, type: "moving", moveY: 55, speed: 1.4, nodeId: "N1" },
        { x: 455, y: 450, w: 130, h: 24, type: "fossil_tree" },
        { x: 635, y: 390, w: 140, h: 22, type: "moving", moveY: 60, speed: 1.6, nodeId: "N2" },
        { x: 850, y: 330, w: 140, h: 22, type: "moving", moveX: 45, speed: 1.75, nodeId: "N3" },
        { x: 1070, y: 250, w: 210, h: 470, type: "stone" }
      ],
      pendulums: [],
      waters: [{ x: 210, y: 635, w: 860, h: 85, riseInterval: 10, riseAmount: 18, minY: 545, tideAmp: 5 }],
      obstacles: [
        { x: 505, y: 40, w: 18, h: 24, type: "drip", targetY: 450, speed: 215, delay: 0.2 },
        { x: 700, y: 50, w: 18, h: 24, type: "drip", targetY: 520, speed: 225, delay: 0.8 }
      ],
      crystals: [
        { x: 312, y: 410 },
        { x: 692, y: 300 },
        { x: 908, y: 275 }
      ]
    },
    {
      name: "4. Resin Storm",
      subtitle: "Limited lives & time! Dodge hardening resin drips on narrow ledges.",
      lives: 3,
      timeLimit: 95,
      spawn: { x: 48, y: 510 },
      goal: { x: 1170, y: 156 },
      nodes: [
        { id: "N1", label: "N1", anchorX: 250, anchorY: 115, tempoList: [96, 128], shiftInterval: 10, initialWeight: 0.9, leverX: 165, leverY: 570 },
        { id: "N2", label: "N2", anchorX: 640, anchorY: 115, tempoList: [118, 82], shiftInterval: 10, initialWeight: -0.85 },
        { id: "N3", label: "N3", anchorX: 1020, anchorY: 115, tempoList: [74, 130], shiftInterval: 10, initialWeight: 0.85 }
      ],
      platforms: [
        { x: 0, y: 570, w: 200, h: 150, type: "stone" },
        { x: 250, y: 500, w: 110, h: 20, type: "moving", moveX: 45, speed: 1.65, nodeId: "N1" },
        { x: 440, y: 435, w: 105, h: 22, type: "fossil_tree" },
        { x: 605, y: 375, w: 110, h: 20, type: "moving", moveY: 55, speed: 1.85, nodeId: "N2" },
        { x: 785, y: 320, w: 100, h: 22, type: "fossil_tree" },
        { x: 930, y: 270, w: 110, h: 20, type: "moving", moveX: 38, speed: 1.9, nodeId: "N3" },
        { x: 1090, y: 230, w: 190, h: 490, type: "stone" }
      ],
      pendulums: [
        { pivotX: 492, pivotY: 185, length: 165, maxAngle: 0.52, speed: 1.8, radius: 17 }
      ],
      waters: [{ x: 200, y: 640, w: 890, h: 80, riseInterval: 10, riseAmount: 24, minY: 535, tideAmp: 6 }],
      obstacles: [
        { x: 482, y: 45, w: 18, h: 24, type: "hardening_drip", targetY: 435, speed: 235, delay: 0.3 },
        { x: 825, y: 35, w: 18, h: 24, type: "hardening_drip", targetY: 320, speed: 245, delay: 1.1 }
      ],
      crystals: [
        { x: 292, y: 445 },
        { x: 648, y: 295 },
        { x: 970, y: 215 }
      ]
    },
    {
      name: "5. Amber Heart Challenge",
      subtitle: "Master all 4 metronome nodes, rising 10s tides, and hardening resin!",
      lives: 3,
      timeLimit: 120,
      spawn: { x: 42, y: 520 },
      goal: { x: 1175, y: 136 },
      nodes: [
        { id: "N1", label: "N1", anchorX: 190, anchorY: 110, tempoList: [90, 122], shiftInterval: 9, initialWeight: 0.9, leverX: 135, leverY: 580 },
        { id: "N2", label: "N2", anchorX: 490, anchorY: 110, tempoList: [116, 78], shiftInterval: 9, initialWeight: -0.85 },
        { id: "N3", label: "N3", anchorX: 790, anchorY: 110, tempoList: [72, 128], shiftInterval: 9, initialWeight: 0.88, leverX: 590, leverY: 440 },
        { id: "N4", label: "N4", anchorX: 1090, anchorY: 110, tempoList: [130, 96], shiftInterval: 9, initialWeight: -0.9 }
      ],
      platforms: [
        { x: 0, y: 580, w: 175, h: 140, type: "stone" },
        { x: 215, y: 515, w: 110, h: 20, type: "moving", moveX: 40, speed: 1.6, nodeId: "N1" },
        { x: 380, y: 465, w: 110, h: 20, type: "moving", moveY: 45, speed: 1.8, nodeId: "N2" },
        { x: 545, y: 440, w: 115, h: 22, type: "fossil_tree" },
        { x: 710, y: 365, w: 115, h: 20, type: "moving", moveX: 42, speed: 1.9, nodeId: "N3" },
        { x: 900, y: 290, w: 115, h: 20, type: "moving", moveY: 45, speed: 2.0, nodeId: "N4" },
        { x: 1100, y: 210, w: 180, h: 510, type: "stone" }
      ],
      pendulums: [
        { pivotX: 602, pivotY: 185, length: 175, maxAngle: 0.56, speed: 2.05, radius: 18 }
      ],
      waters: [{ x: 175, y: 640, w: 925, h: 80, riseInterval: 10, riseAmount: 26, minY: 520, tideAmp: 7 }],
      obstacles: [
        { x: 588, y: 45, w: 18, h: 24, type: "hardening_drip", targetY: 440, speed: 250, delay: 0.2 },
        { x: 1140, y: 35, w: 18, h: 24, type: "hardening_drip", targetY: 210, speed: 240, delay: 1.2 }
      ],
      crystals: [
        { x: 258, y: 460 },
        { x: 590, y: 385 },
        { x: 945, y: 225 }
      ]
    }
  ];

  // =========================================================================
  // MAIN GAME CONTROLLER
  // =========================================================================
  class AmberMetronomeGame {
    constructor() {
      this.canvas = document.getElementById("gameCanvas");
      this.ctx = this.canvas.getContext("2d");

      this.sound = new SoundEngine();
      this.particles = new ParticleSystem();
      this.background = new CavernBackground();

      this.state = GAME_STATES.MENU;
      this.prevMenuReturn = GAME_STATES.MENU;
      this.currentLevelIndex = 0;

      this.saveData = this.loadProgress();
      this.precisionMode = false;

      this.elapsedTime = 0;
      this.levelTimer = 0;
      this.timeRemaining = 0;
      this.totalPlayTime = 0;
      this.score = 0;
      this.lives = 5;
      this.tookResinDamage = false;
      this.metronomeBeatTimer = 0;
      this.beatCount = 0;

      this.input = { left: false, right: false, q: false, e: false, s: false };
      this.activeNodeIndex = 0;
      this.draggedNode = null;

      this.player = null;
      this.nodes = [];
      this.nodeMap = new Map();
      this.platforms = [];
      this.pendulums = [];
      this.waters = [];
      this.obstacles = [];
      this.crystals = [];
      this.goal = null;

      this.cacheDOM();
      this.bindEvents();
      this.renderLevelSelectCards();
      this.loadLevel(0, false);
      this.setState(GAME_STATES.MENU);

      this.lastFrame = performance.now();
      requestAnimationFrame((t) => this.loop(t));
    }

    loadProgress() {
      const defaults = {
        unlockedLevel: 0,
        bestCrystals: LEVEL_DATA.map(() => 0),
        bestScores: LEVEL_DATA.map(() => 0)
      };
      try {
        const raw = localStorage.getItem(SAVE_KEY);
        if (!raw) return defaults;
        const parsed = JSON.parse(raw);
        return {
          unlockedLevel: clamp(Number(parsed.unlockedLevel) || 0, 0, LEVEL_DATA.length - 1),
          bestCrystals: Array.isArray(parsed.bestCrystals) ? parsed.bestCrystals : defaults.bestCrystals,
          bestScores: Array.isArray(parsed.bestScores) ? parsed.bestScores : defaults.bestScores
        };
      } catch {
        return defaults;
      }
    }

    saveProgress() {
      try {
        localStorage.setItem(SAVE_KEY, JSON.stringify(this.saveData));
      } catch {
        // Ignore storage errors
      }
    }

    cacheDOM() {
      this.hud = document.getElementById("hud");
      this.hudLevelName = document.getElementById("hud-level-name");
      this.hudScore = document.getElementById("hud-score");
      this.hudObjective = document.getElementById("hud-objective");
      this.hudTime = document.getElementById("hud-time");
      this.hudLives = document.getElementById("hud-lives");
      this.hudLivesBadge = document.getElementById("hud-lives-badge");
      this.hudWaterFill = document.getElementById("hud-water-fill");
      this.hudWaterText = document.getElementById("hud-water-text");
      this.hudBeatDot = document.getElementById("hud-beat-dot");
      this.hudSyncStatus = document.getElementById("hud-sync-status");
      this.hudMetronomePill = document.getElementById("hud-metronome-pill");
      this.hudResinBadge = document.getElementById("hud-resin-badge");
      this.hudResinWarn = document.getElementById("hud-resin-warn");

      this.screens = {
        [GAME_STATES.MENU]: document.getElementById("screen-menu"),
        [GAME_STATES.LEVEL_SELECT]: document.getElementById("screen-level-select"),
        [GAME_STATES.INSTRUCTIONS]: document.getElementById("screen-instructions"),
        [GAME_STATES.SETTINGS]: document.getElementById("screen-settings"),
        [GAME_STATES.PAUSED]: document.getElementById("screen-pause"),
        [GAME_STATES.LEVEL_COMPLETE]: document.getElementById("screen-level-complete"),
        [GAME_STATES.GAME_OVER]: document.getElementById("screen-game-over"),
        [GAME_STATES.VICTORY]: document.getElementById("screen-victory")
      };

      this.levelGrid = document.getElementById("level-grid");
      this.btnMenuSound = document.getElementById("btn-menu-sound");
      this.btnHudSound = document.getElementById("btn-hud-sound");
      this.btnSettingMusic = document.getElementById("btn-setting-music");
      this.btnSettingSfx = document.getElementById("btn-setting-sfx");
      this.btnSettingAssist = document.getElementById("btn-setting-assist");
      this.completeCrystals = document.getElementById("complete-crystals");
      this.completeTime = document.getElementById("complete-time");
      this.gameoverReason = document.getElementById("gameover-reason");
      this.victoryCrystals = document.getElementById("victory-crystals");
      this.victoryTime = document.getElementById("victory-time");
    }

    getCanvasPoint(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: ((clientX - rect.left) / rect.width) * LOGICAL_WIDTH,
        y: ((clientY - rect.top) / rect.height) * LOGICAL_HEIGHT
      };
    }

    bindEvents() {
      document.getElementById("btn-play").addEventListener("click", () => this.startLevel(this.saveData.unlockedLevel));
      document.getElementById("btn-level-select").addEventListener("click", () => {
        this.prevMenuReturn = GAME_STATES.MENU;
        this.renderLevelSelectCards();
        this.setState(GAME_STATES.LEVEL_SELECT);
      });
      document.getElementById("btn-instructions").addEventListener("click", () => {
        this.prevMenuReturn = GAME_STATES.MENU;
        this.setState(GAME_STATES.INSTRUCTIONS);
      });
      document.getElementById("btn-settings").addEventListener("click", () => {
        this.prevMenuReturn = GAME_STATES.MENU;
        this.setState(GAME_STATES.SETTINGS);
      });
      this.btnMenuSound.addEventListener("click", () => this.toggleSound());

      document.getElementById("btn-levels-back").addEventListener("click", () => {
        this.setState(this.prevMenuReturn === GAME_STATES.PAUSED ? GAME_STATES.PAUSED : GAME_STATES.MENU);
      });
      document.getElementById("btn-instructions-back").addEventListener("click", () => {
        this.setState(this.prevMenuReturn === GAME_STATES.PAUSED ? GAME_STATES.PAUSED : GAME_STATES.MENU);
      });
      document.getElementById("btn-instructions-play").addEventListener("click", () => {
        if (this.prevMenuReturn === GAME_STATES.PAUSED) this.setState(GAME_STATES.PLAYING);
        else this.startLevel(this.saveData.unlockedLevel);
      });

      // Settings Screen
      document.getElementById("btn-settings-back").addEventListener("click", () => this.setState(GAME_STATES.MENU));
      this.btnSettingMusic.addEventListener("click", () => {
        this.sound.musicEnabled = !this.sound.musicEnabled;
        this.btnSettingMusic.textContent = `Music: ${this.sound.musicEnabled ? "On" : "Off"}`;
      });
      this.btnSettingSfx.addEventListener("click", () => {
        this.sound.sfxEnabled = !this.sound.sfxEnabled;
        this.btnSettingSfx.textContent = `SFX: ${this.sound.sfxEnabled ? "On" : "Off"}`;
      });
      this.btnSettingAssist.addEventListener("click", () => {
        this.precisionMode = !this.precisionMode;
        this.btnSettingAssist.textContent = this.precisionMode ? "Precision" : "Standard";
      });
      document.getElementById("btn-setting-reset").addEventListener("click", () => {
        this.saveData = {
          unlockedLevel: 0,
          bestCrystals: LEVEL_DATA.map(() => 0),
          bestScores: LEVEL_DATA.map(() => 0)
        };
        this.saveProgress();
        this.renderLevelSelectCards();
        document.getElementById("btn-setting-reset").textContent = "Cleared!";
        setTimeout(() => {
          document.getElementById("btn-setting-reset").textContent = "Reset Save";
        }, 1200);
      });

      document.getElementById("btn-hud-sound").addEventListener("click", () => this.toggleSound());
      document.getElementById("btn-hud-restart").addEventListener("click", () => this.startLevel(this.currentLevelIndex));
      document.getElementById("btn-hud-pause").addEventListener("click", () => this.setState(GAME_STATES.PAUSED));
      this.hudMetronomePill.addEventListener("click", () => this.confirmActiveNode());

      document.getElementById("btn-resume").addEventListener("click", () => this.setState(GAME_STATES.PLAYING));
      document.getElementById("btn-pause-restart").addEventListener("click", () => this.startLevel(this.currentLevelIndex));
      document.getElementById("btn-pause-instructions").addEventListener("click", () => {
        this.prevMenuReturn = GAME_STATES.PAUSED;
        this.setState(GAME_STATES.INSTRUCTIONS);
      });
      document.getElementById("btn-pause-levels").addEventListener("click", () => {
        this.prevMenuReturn = GAME_STATES.PAUSED;
        this.renderLevelSelectCards();
        this.setState(GAME_STATES.LEVEL_SELECT);
      });
      document.getElementById("btn-pause-menu").addEventListener("click", () => this.setState(GAME_STATES.MENU));

      document.getElementById("btn-next-level").addEventListener("click", () => this.startLevel(this.currentLevelIndex + 1));
      document.getElementById("btn-complete-replay").addEventListener("click", () => this.startLevel(this.currentLevelIndex));
      document.getElementById("btn-complete-levels").addEventListener("click", () => {
        this.prevMenuReturn = GAME_STATES.MENU;
        this.renderLevelSelectCards();
        this.setState(GAME_STATES.LEVEL_SELECT);
      });

      document.getElementById("btn-retry").addEventListener("click", () => this.startLevel(this.currentLevelIndex));
      document.getElementById("btn-gameover-levels").addEventListener("click", () => {
        this.prevMenuReturn = GAME_STATES.MENU;
        this.renderLevelSelectCards();
        this.setState(GAME_STATES.LEVEL_SELECT);
      });
      document.getElementById("btn-gameover-menu").addEventListener("click", () => this.setState(GAME_STATES.MENU));

      document.getElementById("btn-victory-replay").addEventListener("click", () => {
        this.totalPlayTime = 0;
        this.startLevel(0);
      });
      document.getElementById("btn-victory-levels").addEventListener("click", () => {
        this.prevMenuReturn = GAME_STATES.MENU;
        this.renderLevelSelectCards();
        this.setState(GAME_STATES.LEVEL_SELECT);
      });
      document.getElementById("btn-victory-menu").addEventListener("click", () => this.setState(GAME_STATES.MENU));

      window.addEventListener("keydown", (e) => {
        const key = e.key.toLowerCase();
        if (["arrowup", "arrowdown", "arrowleft", "arrowright", " ", "tab"].includes(key)) {
          e.preventDefault();
        }
        if (key === "a" || key === "arrowleft") this.input.left = true;
        if (key === "d" || key === "arrowright") this.input.right = true;
        if (key === "q") this.input.q = true;
        if (key === "e") this.input.e = true;
        if (key === "s" || key === "arrowdown") this.input.s = true;

        if (this.state === GAME_STATES.PLAYING) {
          if (key === "w" || key === "arrowup") this.player.queueJump();
          if (key === " ") this.confirmActiveNode();
          if (key === "tab" && this.nodes.length > 0) {
            this.activeNodeIndex = (this.activeNodeIndex + 1) % this.nodes.length;
          }
          if (["1", "2", "3", "4"].includes(key)) {
            const idx = Number(key) - 1;
            if (idx < this.nodes.length) this.activeNodeIndex = idx;
          }
          if (key === "r") this.startLevel(this.currentLevelIndex);
        }

        if ((key === "p" || key === "escape") && (this.state === GAME_STATES.PLAYING || this.state === GAME_STATES.PAUSED)) {
          this.setState(this.state === GAME_STATES.PLAYING ? GAME_STATES.PAUSED : GAME_STATES.PLAYING);
        }
        if (key === "m") this.toggleSound();
      });

      window.addEventListener("keyup", (e) => {
        const key = e.key.toLowerCase();
        if (key === "a" || key === "arrowleft") this.input.left = false;
        if (key === "d" || key === "arrowright") this.input.right = false;
        if (key === "q") this.input.q = false;
        if (key === "e") this.input.e = false;
        if (key === "s" || key === "arrowdown") this.input.s = false;
      });

      this.canvas.addEventListener("mousedown", (e) => {
        if (this.state !== GAME_STATES.PLAYING) return;
        const pt = this.getCanvasPoint(e.clientX, e.clientY);
        for (let i = 0; i < this.nodes.length; i++) {
          const node = this.nodes[i];
          const wp = node.getWeightScreenPos();
          const onWeight = Math.abs(pt.x - wp.x) <= 28 && Math.abs(pt.y - wp.y) <= 28;
          const onTrack = Math.abs(pt.x - node.anchorX) <= node.armHalfWidth + 16 && Math.abs(pt.y - node.anchorY) <= 28;
          if (onWeight || onTrack) {
            if (node.submerged) {
              this.sound.syncFail();
              this.particles.emitText(node.anchorX, node.anchorY - 36, "LEVER SUBMERGED!", "#ff6b4a");
              return;
            }
            this.activeNodeIndex = i;
            this.draggedNode = node;
            node.dragging = true;
            node.setWeightFromMouseX(pt.x);
            return;
          }
        }
      });

      window.addEventListener("mousemove", (e) => {
        if (!this.draggedNode || this.state !== GAME_STATES.PLAYING) return;
        const pt = this.getCanvasPoint(e.clientX, e.clientY);
        this.draggedNode.setWeightFromMouseX(pt.x);
      });

      window.addEventListener("mouseup", () => {
        if (this.draggedNode) {
          if (this.draggedNode.isWithinTolerance()) {
            this.draggedNode.confirmRhythm(this.sound, this.particles, (pts) => this.addScore(pts));
          }
          this.draggedNode.dragging = false;
          this.draggedNode = null;
        }
      });
    }

    addScore(points) {
      this.score += points;
    }

    confirmActiveNode() {
      const node = this.nodes[this.activeNodeIndex];
      if (!node) return;
      node.confirmRhythm(this.sound, this.particles, (pts) => this.addScore(pts));
    }

    toggleSound() {
      this.sound.enabled = !this.sound.enabled;
      this.btnMenuSound.textContent = `Audio: ${this.sound.enabled ? "On" : "Off"}`;
      this.btnHudSound.textContent = this.sound.enabled ? "🔊" : "🔇";
    }

    setState(newState) {
      this.state = newState;
      Object.values(this.screens).forEach((el) => el.classList.remove("active"));
      if (this.screens[newState]) this.screens[newState].classList.add("active");
      const showHud = newState === GAME_STATES.PLAYING || newState === GAME_STATES.PAUSED;
      this.hud.classList.toggle("hidden", !showHud);
    }

    renderLevelSelectCards() {
      this.levelGrid.innerHTML = "";
      LEVEL_DATA.forEach((lvl, idx) => {
        const unlocked = idx <= this.saveData.unlockedLevel;
        const card = document.createElement("div");
        card.className = `level-card${unlocked ? "" : " locked"}`;
        const best = this.saveData.bestCrystals[idx] || 0;
        const bestScore = this.saveData.bestScores[idx] || 0;
        const total = lvl.crystals.length;
        card.innerHTML = `
          <div>
            <div class="level-card-num">CHAMBER 0${idx + 1} ${unlocked ? "" : "• LOCKED"}</div>
            <div class="level-card-title">${lvl.name}</div>
            <p class="level-card-desc">${lvl.subtitle}</p>
          </div>
          <div class="level-card-meta">
            <span>Amber: ${best}/${total} • Best: ${bestScore}</span>
            <button class="btn btn-small ${unlocked ? "btn-primary" : "btn-ghost"}" type="button" ${unlocked ? "" : "disabled"}>
              ${unlocked ? "Play" : "Locked"}
            </button>
          </div>
        `;
        if (unlocked) {
          card.querySelector("button").addEventListener("click", () => this.startLevel(idx));
        }
        this.levelGrid.appendChild(card);
      });
    }

    loadLevel(index, resetTimer = true) {
      this.currentLevelIndex = clamp(index, 0, LEVEL_DATA.length - 1);
      const data = LEVEL_DATA[this.currentLevelIndex];
      const tolOverride = this.precisionMode ? 6 : null;

      this.player = new Player(data.spawn.x, data.spawn.y);
      this.nodes = data.nodes.map((n, idx) => new MetronomeNode(n, idx, tolOverride));
      this.nodeMap = new Map(this.nodes.map((n) => [n.id, n]));
      this.activeNodeIndex = 0;

      this.platforms = data.platforms.map((p) => new Platform(p));
      this.pendulums = data.pendulums.map((p) => new Pendulum(p));
      this.waters = data.waters.map((w) => new Water(w));
      this.obstacles = data.obstacles.map((o) => new Obstacle(o));
      this.crystals = data.crystals.map((c) => new Crystal(c.x, c.y));
      this.goal = new MetronomeGoal(data.goal.x, data.goal.y);

      this.lives = data.lives || 3;
      this.timeRemaining = data.timeLimit || 0;
      this.score = 0;
      this.tookResinDamage = false;
      if (resetTimer) this.levelTimer = 0;
      this.updateHUD();
    }

    startLevel(index) {
      this.loadLevel(index, true);
      this.setState(GAME_STATES.PLAYING);
      this.sound.ensureContext();
    }

    handlePlayerHit(reason) {
      this.lives -= 1;
      if (this.lives <= 0) {
        this.gameoverReason.textContent = reason;
        this.setState(GAME_STATES.GAME_OVER);
      } else {
        this.player.respawn();
        this.particles.emitText(this.player.x + 13, this.player.y - 18, `LIVES LEFT: ${this.lives}`, "#ff8a65");
      }
    }

    completeLevel() {
      const collected = this.crystals.filter((c) => c.collected).length;
      const speedBonus = Math.max(0, Math.round((100 - this.levelTimer) * 5));
      const resinBonus = this.tookResinDamage ? 0 : 200;
      this.score += speedBonus + resinBonus;

      this.saveData.bestCrystals[this.currentLevelIndex] = Math.max(
        this.saveData.bestCrystals[this.currentLevelIndex] || 0,
        collected
      );
      this.saveData.bestScores[this.currentLevelIndex] = Math.max(
        this.saveData.bestScores[this.currentLevelIndex] || 0,
        this.score
      );
      if (this.currentLevelIndex + 1 < LEVEL_DATA.length) {
        this.saveData.unlockedLevel = Math.max(this.saveData.unlockedLevel, this.currentLevelIndex + 1);
      }
      this.saveProgress();

      this.totalPlayTime += this.levelTimer;
      this.sound.win();

      if (this.currentLevelIndex >= LEVEL_DATA.length - 1) {
        const totalBestScore = this.saveData.bestScores.reduce((a, b) => a + b, 0);
        this.victoryCrystals.textContent = `${totalBestScore} PTS`;
        this.victoryTime.textContent = formatTime(this.totalPlayTime);
        this.setState(GAME_STATES.VICTORY);
      } else {
        this.completeCrystals.textContent = `${this.score} PTS`;
        this.completeTime.textContent = formatTime(this.levelTimer);
        this.setState(GAME_STATES.LEVEL_COMPLETE);
      }
    }

    updateHUD() {
      const data = LEVEL_DATA[this.currentLevelIndex];
      const collected = this.crystals.filter((c) => c.collected).length;
      const syncedCount = this.nodes.filter((n) => n.synced).length;

      this.hudLevelName.textContent = data.name;
      this.hudScore.textContent = String(this.score);
      this.hudObjective.textContent = `${collected}/${this.crystals.length} Amber • ${syncedCount}/${this.nodes.length} Sync`;
      this.hudTime.textContent = data.timeLimit > 0 ? formatTime(this.timeRemaining) : formatTime(this.levelTimer);
      this.hudLives.textContent = String(this.lives);
      this.hudLivesBadge.classList.toggle("warn", this.lives <= 1);

      const waterPct = this.waters.length > 0 ? this.waters[0].getLevelPercent() : 10;
      this.hudWaterFill.style.width = `${waterPct}%`;
      this.hudWaterText.textContent = `${waterPct}%`;

      const active = this.nodes[this.activeNodeIndex];
      if (active) {
        const cadenceTxt = active.synced ? "ALIGNED" : "UNSTABLE";
        this.hudSyncStatus.textContent = `${active.label}: ${active.getCurrentBPM()}/${active.targetBPM} BPM • ${cadenceTxt}`;
      }

      const resinAlert = this.obstacles.some((o) => o.warningActive || o.hardened);
      this.hudResinBadge.classList.toggle("active", resinAlert);
      this.hudResinWarn.textContent = resinAlert ? "ACTIVE!" : "CLEAR";
    }

    update(dt) {
      this.elapsedTime += dt;
      this.particles.update(dt, this.elapsedTime);

      if (this.state !== GAME_STATES.PLAYING) {
        for (const p of this.pendulums) p.update(this.elapsedTime);
        return;
      }

      this.levelTimer += dt;
      const levelCfg = LEVEL_DATA[this.currentLevelIndex];
      if (levelCfg.timeLimit > 0) {
        this.timeRemaining -= dt;
        if (this.timeRemaining <= 0) {
          this.sound.hurt();
          this.gameoverReason.textContent = "Time expired before the amber cadence was locked.";
          this.setState(GAME_STATES.GAME_OVER);
          return;
        }
      }

      const activeNode = this.nodes[this.activeNodeIndex];
      if (activeNode) {
        if (this.input.q) activeNode.slideWeight(-1.15 * dt, this.sound);
        if (this.input.e) activeNode.slideWeight(1.15 * dt, this.sound);
        if (this.input.s) activeNode.moveTowardCenter(1.15 * dt, this.sound);
      }

      this.metronomeBeatTimer += dt;
      if (this.metronomeBeatTimer >= 0.75) {
        this.metronomeBeatTimer -= 0.75;
        this.beatCount = (this.beatCount + 1) % 4;
        this.sound.tick(this.beatCount === 0);
        this.hudBeatDot.classList.add("tick");
        setTimeout(() => this.hudBeatDot.classList.remove("tick"), 110);
      }

      for (const w of this.waters) w.update(dt, this.particles, this.sound);
      for (const node of this.nodes) node.update(dt, this.waters, this.elapsedTime, this.particles, this.sound);
      for (const p of this.platforms) p.update(dt, this.elapsedTime, this.nodeMap);
      for (const pend of this.pendulums) pend.update(this.elapsedTime);
      for (const obs of this.obstacles) obs.update(dt, this.sound, this.particles);

      this.player.update(dt, this.input, this.platforms, this.sound, this.particles, (plat) => {
        this.addScore(100);
        this.particles.emitText(plat.x + plat.w / 2, plat.y - 18, "+100 CROSSED!", "#81ec86");
      });

      for (const c of this.crystals) {
        if (!c.collected && rectsOverlap(this.player, c)) {
          c.collected = true;
          this.addScore(50);
          this.sound.crystal();
          this.particles.emit(c.x + c.w / 2, c.y + c.h / 2, 14, { color: "#ffe082" });
        }
      }

      if (this.player.invulnTimer <= 0) {
        for (const water of this.waters) {
          if (water.containsPlayer(this.player, this.elapsedTime)) {
            this.sound.splash();
            this.particles.emit(this.player.x + 13, water.y, 16, { color: "#7ee8fa" });
            this.handlePlayerHit("Submerged in the rising underground water.");
            return;
          }
        }

        if (this.player.y > LOGICAL_HEIGHT + 40) {
          this.sound.hurt();
          this.handlePlayerHit("Lost into the bottomless amber abyss.");
          return;
        }

        for (const obs of this.obstacles) {
          if (rectsOverlap(this.player, obs.getHitbox())) {
            this.tookResinDamage = true;
            this.sound.hurt();
            this.handlePlayerHit("Struck by hardening amber resin.");
            return;
          }
        }

        for (const pend of this.pendulums) {
          const dx = this.player.x + this.player.w / 2 - pend.bobX;
          const dy = this.player.y + this.player.h / 2 - pend.bobY;
          if (Math.hypot(dx, dy) < pend.radius + 10) {
            this.sound.hurt();
            this.handlePlayerHit("Clipped by a swinging clockwork pendulum.");
            return;
          }
        }
      }

      const allCrystals = this.crystals.every((c) => c.collected);
      const allSynced = this.nodes.every((n) => n.synced);
      if (allCrystals && allSynced && rectsOverlap(this.player, this.goal)) {
        this.completeLevel();
        return;
      }

      this.updateHUD();
    }

    draw() {
      const ctx = this.ctx;
      this.background.draw(ctx, this.elapsedTime);
      this.particles.drawAmbient(ctx, this.elapsedTime);

      for (const p of this.platforms) p.draw(ctx, this.elapsedTime);
      for (let i = 0; i < this.nodes.length; i++) {
        this.nodes[i].draw(ctx, i === this.activeNodeIndex);
      }
      for (const pend of this.pendulums) pend.draw(ctx);
      for (const obs of this.obstacles) obs.draw(ctx, this.elapsedTime);
      for (const c of this.crystals) c.draw(ctx, this.elapsedTime);

      const goalUnlocked = this.crystals.every((c) => c.collected) && this.nodes.every((n) => n.synced);
      if (this.goal) this.goal.draw(ctx, this.elapsedTime, goalUnlocked);
      if (this.player) this.player.draw(ctx, this.elapsedTime);
      for (const water of this.waters) water.draw(ctx, this.elapsedTime);

      this.particles.drawEffects(ctx);
    }

    loop(now) {
      const dt = Math.min(0.033, Math.max(0.001, (now - this.lastFrame) / 1000));
      this.lastFrame = now;
      this.update(dt);
      this.draw();
      requestAnimationFrame((t) => this.loop(t));
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    new AmberMetronomeGame();
  });
})();
