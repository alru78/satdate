/* Satdate core for ruxit.tech/satdate, compiled to WebAssembly with FTLC,
   the Faster Than Light Compiler (https://rysana.com/ftlc).

   Satdate D@B: D = whole days since the Bitcoin genesis block (2009-01-03 = day 0),
   B = Swatch .beats (1000 per day, from midnight Biel Mean Time = UTC+1).
   The warp field: stars fly toward the viewer; every so often the ship jumps to warp
   and they stretch into streaks. The page only draws what this module computes. */

#define EXPORT(n) __attribute__((export_name(n)))

static const long long GENESIS = 14247;          /* 2009-01-03 as days since 1970-01-01 */
static const long long DAY_MS = 86400000, BMT = 3600000;

EXPORT("sd_day")  int sd_day(double ms)  { long long t = (long long)ms + BMT; return (int)(t / DAY_MS - GENESIS); }
EXPORT("sd_beat") int sd_beat(double ms) { long long t = (long long)ms + BMT; return (int)((t % DAY_MS) / 86400); }

/* ---------- warp field ---------- */
#define MAXS 900
typedef struct { float x, y, z, hue; } Star;
static Star st[MAXS];
static float out[MAXS * 6];                        /* per star: x0 y0 x1 y1 brightness hue */
static int ns;
static unsigned int rng = 0x5a7da7e;
static double clock_s, next_jump = 9.0, jump_t = -1.0;

static float rnd(void) { rng ^= rng << 13; rng ^= rng >> 17; rng ^= rng << 5; return (rng & 0xffffff) / 16777216.0f; }
static void spawn(Star *s, int far) {
    s->x = rnd() * 2.0f - 1.0f; s->y = rnd() * 2.0f - 1.0f;
    s->z = far ? 0.75f + rnd() * 0.25f : 0.02f + rnd() * 0.98f;
    s->hue = rnd();                                /* mostly ice blue, some orange */
}

EXPORT("wf_init") float *wf_init(int n, unsigned int seed) {
    ns = n < 1 ? 1 : n > MAXS ? MAXS : n;
    rng = seed ? seed : 0x5a7da7e;
    for (int i = 0; i < ns; i++) spawn(&st[i], 0);
    return out;
}

/* warp factor 0..1: cruise, then a jump every 14-30 s (ramp up 1.2 s, hold 1.8 s, ramp down 1.5 s) */
static float warp(void) {
    if (jump_t < 0 && clock_s >= next_jump) jump_t = 0;
    if (jump_t < 0) return 0;
    double t = jump_t;
    if (t > 4.5) { jump_t = -1; next_jump = clock_s + 14.0 + rnd() * 16.0; return 0; }
    float w = t < 1.2 ? (float)(t / 1.2) : t < 3.0 ? 1.0f : (float)(1.0 - (t - 3.0) / 1.5);
    return w * w * (3.0f - 2.0f * w);              /* smoothstep */
}

EXPORT("wf_step") float wf_step(double dt, float w, float h) {
    if (dt > 0.1) dt = 0.1;
    clock_s += dt; if (jump_t >= 0) jump_t += dt;
    float k = warp();
    float speed = 0.06f + k * 1.9f;                /* depth units per second */
    float trail = 0.004f + k * 0.16f;              /* streak length in depth */
    float cx = w * 0.5f, cy = h * 0.42f, f = (w > h ? w : h) * 0.5f;
    for (int i = 0; i < ns; i++) {
        Star *s = &st[i];
        s->z -= speed * (float)dt;
        if (s->z <= 0.02f) spawn(s, 1);
        float z0 = s->z, z1 = s->z + trail;
        float x0 = cx + s->x / z0 * f, y0 = cy + s->y / z0 * f;
        if (x0 < -50 || x0 > w + 50 || y0 < -50 || y0 > h + 50) { spawn(s, 1); z0 = s->z; z1 = z0 + trail;
            x0 = cx + s->x / z0 * f; y0 = cy + s->y / z0 * f; }
        float *o = &out[i * 6];
        o[0] = x0; o[1] = y0; o[2] = cx + s->x / z1 * f; o[3] = cy + s->y / z1 * f;
        float b = 0.18f + 0.82f * (1.0f - z0); o[4] = b * (0.7f + 0.3f * k); o[5] = s->hue;
    }
    return k;                                      /* the page uses it for the glow */
}

int main(void) { return 0; }
