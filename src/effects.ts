interface EmberParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  ageMs: number;
  lifeMs: number;
}

interface FireBombBurst {
  readonly cx: number;
  readonly cy: number;
  readonly cellSize: number;
  readonly accentColor: string;
  ageMs: number;
  readonly durationMs: number;
  readonly particles: EmberParticle[];
}

const FIRE_COLORS = [
  "#ffffff",
  "#fef08a",
  "#fbbf24",
  "#f97316",
  "#ef4444",
];

/**
 * Manages radial fire-bomb flash bursts and ember particles whenever a snake eats food.
 */
export class FireBombEffectSystem {
  private readonly bursts: FireBombBurst[] = [];

  trigger(
    gridX: number,
    gridY: number,
    cellSize: number,
    accentColor = "#fb923c",
  ): void {
    const cx = (gridX + 0.5) * cellSize;
    const cy = (gridY + 0.5) * cellSize;
    const particles: EmberParticle[] = [];
    const count = 16;

    for (let i = 0; i < count; i++) {
      const baseAngle = (Math.PI * 2 * i) / count;
      const angle = baseAngle + (Math.random() - 0.5) * 0.35;
      const speed = cellSize * (2.6 + Math.random() * 4.2);
      const color =
        i % 4 === 0
          ? accentColor
          : FIRE_COLORS[Math.floor(Math.random() * FIRE_COLORS.length)];

      particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: Math.max(1.8, cellSize * (0.1 + Math.random() * 0.12)),
        color,
        ageMs: 0,
        lifeMs: 320 + Math.random() * 180,
      });
    }

    this.bursts.push({
      cx,
      cy,
      cellSize,
      accentColor,
      ageMs: 0,
      durationMs: 420,
      particles,
    });
  }

  clear(): void {
    this.bursts.length = 0;
  }

  updateAndDraw(ctx: CanvasRenderingContext2D, dtMs: number): void {
    if (this.bursts.length === 0) {
      return;
    }

    const dtSec = Math.min(dtMs, 64) / 1000;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    for (let b = this.bursts.length - 1; b >= 0; b--) {
      const burst = this.bursts[b];
      burst.ageMs += dtMs;
      const t = Math.min(1, burst.ageMs / burst.durationMs);

      // 1. Central radial fireball flash
      const flashAlpha = Math.max(0, 1 - t * 1.15);
      if (flashAlpha > 0) {
        const coreRadius = burst.cellSize * (0.65 + t * 1.65);
        const grad = ctx.createRadialGradient(
          burst.cx,
          burst.cy,
          0,
          burst.cx,
          burst.cy,
          coreRadius,
        );
        grad.addColorStop(0, `rgba(255, 255, 235, ${flashAlpha})`);
        grad.addColorStop(0.32, `rgba(253, 224, 71, ${flashAlpha * 0.92})`);
        grad.addColorStop(0.65, `rgba(249, 115, 22, ${flashAlpha * 0.68})`);
        grad.addColorStop(1, "rgba(239, 68, 68, 0)");

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(burst.cx, burst.cy, coreRadius, 0, Math.PI * 2);
        ctx.fill();
      }

      // 2. Expanding shockwave ring
      const ringAlpha = Math.max(0, (1 - t) * 0.85);
      if (ringAlpha > 0) {
        const ringRadius = burst.cellSize * (0.4 + t * 2.2);
        ctx.strokeStyle = `rgba(251, 146, 60, ${ringAlpha})`;
        ctx.lineWidth = Math.max(1.2, (1 - t) * 3.5);
        ctx.beginPath();
        ctx.arc(burst.cx, burst.cy, ringRadius, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 3. Radiating fire ember sparks
      let aliveParticles = 0;
      for (const p of burst.particles) {
        p.ageMs += dtMs;
        if (p.ageMs >= p.lifeMs) {
          continue;
        }
        aliveParticles++;
        p.x += p.vx * dtSec;
        p.y += p.vy * dtSec;
        p.vx *= 0.92;
        p.vy *= 0.92;

        const pt = p.ageMs / p.lifeMs;
        const alpha = Math.max(0, 1 - pt);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * (1 - pt * 0.45), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      if (t >= 1 && aliveParticles === 0) {
        this.bursts.splice(b, 1);
      }
    }

    ctx.restore();
  }
}
