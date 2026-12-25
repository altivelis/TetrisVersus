"""
Generate arcade-quality WAV sound effect assets for Tetris & Puyo Puyo Versus
into `public/sfx/*.wav` using vectorized NumPy DSP synthesis.
"""
import math
import os
import wave
import numpy as np

SR = 22050
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "sfx")


def write_wav(name: str, samples: np.ndarray) -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    peak = float(np.max(np.abs(samples))) if len(samples) else 1.0
    if peak > 0.95:
        samples = samples * (0.95 / peak)
    pcm = np.clip(samples * 32767.0, -32768, 32767).astype(np.int16)
    path = os.path.join(OUT_DIR, f"{name}.wav")
    with wave.open(path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())


def t_arr(dur: float) -> np.ndarray:
    return np.linspace(0.0, dur, max(1, int(SR * dur)), endpoint=False, dtype=np.float64)


def env_exp(t: np.ndarray, attack: float, decay: float) -> np.ndarray:
    e = np.exp(-t / max(1e-4, decay))
    if attack > 0:
        ramp = np.clip(t / attack, 0.0, 1.0)
        e *= ramp
    # Soft fade-out last 4ms to prevent clicks
    tail = min(len(t), int(SR * 0.004))
    if tail > 1:
        e[-tail:] *= np.linspace(1.0, 0.0, tail)
    return e


def lowpass_simple(x: np.ndarray, cutoff_hz: float) -> np.ndarray:
    rc = 1.0 / (2.0 * math.pi * cutoff_hz)
    dt = 1.0 / SR
    alpha = dt / (rc + dt)
    out = np.empty_like(x)
    acc = 0.0
    for i in range(len(x)):
        acc += alpha * (x[i] - acc)
        out[i] = acc
    return out


def fm_bell(t: np.ndarray, freq: float, mod_ratio: float = 2.0, mod_index: float = 1.8, decay: float = 0.16) -> np.ndarray:
    mod_env = np.exp(-t / max(0.015, decay * 0.45))
    mod = mod_index * mod_env * np.sin(2.0 * np.pi * freq * mod_ratio * t)
    car = np.sin(2.0 * np.pi * freq * t + mod)
    harm = 0.25 * np.sin(2.0 * np.pi * freq * 3.0 * t) * np.exp(-t / max(0.015, decay * 0.3))
    return (car + harm) * env_exp(t, 0.003, decay)


def pitch_sweep(t: np.ndarray, f0: float, f1: float, curve: float = 1.0) -> np.ndarray:
    u = np.linspace(0.0, 1.0, len(t), endpoint=False)
    freqs = f0 * ((f1 / f0) ** (u ** curve))
    phase = 2.0 * np.pi * np.cumsum(freqs) / SR
    return np.sin(phase)


def mix_at(buf: np.ndarray, clip: np.ndarray, offset_sec: float, gain: float = 1.0) -> None:
    idx = int(offset_sec * SR)
    end = min(len(buf), idx + len(clip))
    if idx < len(buf) and end > idx:
        buf[idx:end] += clip[: end - idx] * gain


def add_shimmer_reverb(x: np.ndarray, wet: float = 0.22) -> np.ndarray:
    pad = np.zeros(len(x) + int(SR * 0.18), dtype=np.float64)
    pad[: len(x)] = x
    for d_ms, g in [(23, 0.45), (47, 0.30), (79, 0.20), (113, 0.12)]:
        d = int(SR * d_ms / 1000.0)
        pad[d : d + len(x)] += x * (wet * g)
    return pad


def generate_all() -> None:
    rng = np.random.default_rng(20261220)

    # ===== TETRIS CORE SFX =====
    # 1. Move: crisp mechanical tactile click
    t = t_arr(0.036)
    click = pitch_sweep(t, 640, 260, 0.6) * env_exp(t, 0.001, 0.012) * 0.55
    noise = lowpass_simple(rng.standard_normal(len(t)), 3200) * env_exp(t, 0.001, 0.006) * 0.3
    write_wav("move", click + noise)

    # 2. Rotate: bright crystalline snap
    t = t_arr(0.055)
    rot = pitch_sweep(t, 580, 1080, 0.7) * env_exp(t, 0.002, 0.022) * 0.5
    rot += fm_bell(t, 1180, 2.5, 1.0, 0.025) * 0.35
    write_wav("rotate", rot)

    # 3. Soft drop: soft muted pip
    t = t_arr(0.025)
    write_wav("soft_drop", pitch_sweep(t, 340, 210) * env_exp(t, 0.001, 0.009) * 0.35)

    # 4. Hard drop: punchy arcade sub-thud + crisp transient
    t = t_arr(0.12)
    thud = pitch_sweep(t, 210, 44, 0.45) * env_exp(t, 0.001, 0.048) * 0.85
    slap = lowpass_simple(rng.standard_normal(len(t)), 1900) * env_exp(t, 0.001, 0.015) * 0.45
    write_wav("hard_drop", thud + slap)

    # 5. Lock: subtle clean click
    t = t_arr(0.045)
    write_wav("lock", pitch_sweep(t, 280, 130) * env_exp(t, 0.001, 0.018) * 0.45)

    # 6. Hold: silky two-step harmonic swap
    t = t_arr(0.11)
    hold = pitch_sweep(t, 440, 680, 0.7) * env_exp(t, 0.004, 0.045) * 0.45
    hold += fm_bell(t, 880, 1.5, 0.9, 0.05) * 0.3
    write_wav("hold", hold)

    # 7. Line Clears 1, 2, 3, Tetris
    clear_chords = {
        "clear_1": [523.25, 659.25],
        "clear_2": [587.33, 739.99, 880.0],
        "clear_3": [659.25, 783.99, 987.77, 1174.66],
    }
    for name, notes in clear_chords.items():
        buf = np.zeros(int(SR * 0.34), dtype=np.float64)
        for i, freq in enumerate(notes):
            nt = t_arr(0.22)
            mix_at(buf, fm_bell(nt, freq, 2.0, 1.4, 0.12), i * 0.032, 0.48)
        write_wav(name, add_shimmer_reverb(buf, 0.25))

    # Tetris (4-line clear): triumphant 4-note crystal fanfare + sub impact
    buf = np.zeros(int(SR * 0.56), dtype=np.float64)
    tb = t_arr(0.16)
    mix_at(buf, pitch_sweep(tb, 160, 55, 0.5) * env_exp(tb, 0.002, 0.09), 0.0, 0.55)
    for i, freq in enumerate([523.25, 659.25, 783.99, 1046.5, 1318.51]):
        nt = t_arr(0.32)
        mix_at(buf, fm_bell(nt, freq, 2.0, 2.1, 0.19), i * 0.042, 0.42)
    write_wav("clear_tetris", add_shimmer_reverb(buf, 0.30))

    # T-Spin: dramatic electric synth whip + glowing chord
    buf = np.zeros(int(SR * 0.48), dtype=np.float64)
    wt = t_arr(0.15)
    whip = pitch_sweep(wt, 260, 1380, 0.65) * env_exp(wt, 0.003, 0.075) * 0.45
    mix_at(buf, whip, 0.0, 1.0)
    for i, freq in enumerate([440.0, 554.37, 659.25, 987.77]):
        nt = t_arr(0.32)
        mix_at(buf, fm_bell(nt, freq, 3.0, 2.4, 0.18), 0.03 + i * 0.028, 0.36)
    write_wav("tspin", add_shimmer_reverb(buf, 0.32))

    # T-Spin Mini
    buf = np.zeros(int(SR * 0.30), dtype=np.float64)
    wt = t_arr(0.10)
    mix_at(buf, pitch_sweep(wt, 360, 960, 0.7) * env_exp(wt, 0.002, 0.05), 0.0, 0.45)
    nt = t_arr(0.20)
    mix_at(buf, fm_bell(nt, 783.99, 2.5, 1.6, 0.11), 0.025, 0.45)
    write_wav("tspin_mini", add_shimmer_reverb(buf, 0.22))

    # Perfect Clear: radiant golden ascending fanfare
    buf = np.zeros(int(SR * 0.78), dtype=np.float64)
    pc_notes = [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98, 2093.0]
    for i, freq in enumerate(pc_notes):
        nt = t_arr(0.38)
        mix_at(buf, fm_bell(nt, freq, 2.0, 2.0, 0.22), i * 0.05, 0.36)
    write_wav("perfect_clear", add_shimmer_reverb(buf, 0.35))

    # REN 1..8 ascending crystalline combo bells
    ren_scale = [523.25, 587.33, 659.25, 739.99, 783.99, 880.0, 987.77, 1174.66]
    for idx, freq in enumerate(ren_scale, start=1):
        buf = np.zeros(int(SR * 0.28), dtype=np.float64)
        nt = t_arr(0.22)
        mix_at(buf, fm_bell(nt, freq, 2.0, 1.5 + idx * 0.15, 0.13), 0.0, 0.52)
        mix_at(buf, fm_bell(nt, freq * 1.5, 2.0, 1.0, 0.10), 0.022, 0.28)
        write_wav(f"ren_{idx}", add_shimmer_reverb(buf, 0.22))

    # ===== PUYO PUYO SFX =====
    # Puyo Move: soft elastic pip
    t = t_arr(0.035)
    write_wav("puyo_move", pitch_sweep(t, 420, 560, 0.7) * env_exp(t, 0.002, 0.013) * 0.45)

    # Puyo Rotate: bouncy gelatinous up-bloop
    t = t_arr(0.062)
    bloop = pitch_sweep(t, 330, 740, 0.55) * env_exp(t, 0.003, 0.025) * 0.55
    bloop += pitch_sweep(t, 660, 1180, 0.6) * env_exp(t, 0.004, 0.018) * 0.25
    write_wav("puyo_rotate", bloop)

    # Puyo Land: squishy elastic jelly thump
    t = t_arr(0.075)
    land = pitch_sweep(t, 260, 105, 0.55) * env_exp(t, 0.002, 0.032) * 0.65
    wobble = np.sin(2.0 * np.pi * 190 * t + 1.5 * np.sin(2.0 * np.pi * 38 * t)) * env_exp(t, 0.005, 0.028) * 0.25
    write_wav("puyo_land", land + wobble)

    # Puyo Chains 1..8: iconic bubbly water-pop + rising sparkling chime!
    chain_roots = [392.0, 440.0, 493.88, 523.25, 587.33, 659.25, 783.99, 987.77]
    for idx, root in enumerate(chain_roots, start=1):
        dur = 0.28 + idx * 0.025
        buf = np.zeros(int(SR * dur), dtype=np.float64)
        # Signature bubbly Puyo pop (rapid pitch-up droplet!)
        pt = t_arr(0.085)
        pop = pitch_sweep(pt, root * 0.65, root * 2.15, 0.42) * env_exp(pt, 0.002, 0.034) * 0.55
        mix_at(buf, pop, 0.0, 1.0)
        # Second tiny bubble pop for multi-puyo richness
        pt2 = t_arr(0.07)
        pop2 = pitch_sweep(pt2, root * 0.85, root * 2.45, 0.45) * env_exp(pt2, 0.002, 0.028) * 0.35
        mix_at(buf, pop2, 0.024, 1.0)
        # Rising shimmering chime chord (grows richer with higher chain!)
        intervals = [1.0, 1.25, 1.5] if idx < 5 else [1.0, 1.25, 1.5, 2.0]
        for j, ratio in enumerate(intervals):
            nt = t_arr(0.24)
            mix_at(buf, fm_bell(nt, root * ratio, 2.0, 1.3 + idx * 0.18, 0.14), 0.015 + j * 0.022, 0.34)
        if idx >= 5:
            # Dramatic bass punch on big chains!
            bt = t_arr(0.14)
            mix_at(buf, pitch_sweep(bt, 175, 52, 0.5) * env_exp(bt, 0.002, 0.075), 0.0, 0.48)
        write_wav(f"puyo_chain_{idx}", add_shimmer_reverb(buf, 0.26 + idx * 0.015))

    # Puyo All Clear: dazzling twinkling chimes
    buf = np.zeros(int(SR * 0.72), dtype=np.float64)
    for i, f in enumerate([659.25, 783.99, 987.77, 1318.51, 1567.98, 1975.53]):
        nt = t_arr(0.32)
        mix_at(buf, fm_bell(nt, f, 2.5, 1.8, 0.2), i * 0.048, 0.38)
    write_wav("puyo_all_clear", add_shimmer_reverb(buf, 0.35))

    # ===== VERSUS / PROJECTILE / MATCH SFX =====
    # Garbage Launch: PPT2-style energy orb whoosh across screen!
    t = t_arr(0.26)
    whoosh = lowpass_simple(rng.standard_normal(len(t)), 2400) * env_exp(t, 0.02, 0.09) * 0.35
    orb = pitch_sweep(t, 340, 1240, 0.55) * env_exp(t, 0.008, 0.11) * 0.45
    orb += fm_bell(t, 880, 2.0, 1.4, 0.09) * 0.25
    write_wav("garbage_launch", add_shimmer_reverb(whoosh + orb, 0.22))

    # Garbage Cancel (Offsetting): crystal deflect shimmer
    buf = np.zeros(int(SR * 0.24), dtype=np.float64)
    for i, f in enumerate([987.77, 1318.51, 1760.0]):
        nt = t_arr(0.15)
        mix_at(buf, fm_bell(nt, f, 3.0, 1.8, 0.08), i * 0.02, 0.38)
    write_wav("garbage_cancel", add_shimmer_reverb(buf, 0.24))

    # Garbage Hit Small: solid stone thud
    t = t_arr(0.16)
    hit = pitch_sweep(t, 165, 52, 0.5) * env_exp(t, 0.002, 0.07) * 0.75
    grit = lowpass_simple(rng.standard_normal(len(t)), 1400) * env_exp(t, 0.002, 0.045) * 0.45
    write_wav("garbage_hit_small", hit + grit)

    # Garbage Hit Big: heavy boulder impact + rumble
    buf = np.zeros(int(SR * 0.42), dtype=np.float64)
    for i, (off, f0, g) in enumerate([(0.0, 150, 0.8), (0.045, 130, 0.65), (0.09, 110, 0.55)]):
        bt = t_arr(0.25)
        imp = pitch_sweep(bt, f0, 34, 0.45) * env_exp(bt, 0.002, 0.11)
        rumble = lowpass_simple(rng.standard_normal(len(bt)), 950) * env_exp(bt, 0.003, 0.12) * 0.55
        mix_at(buf, imp + rumble, off, g)
    write_wav("garbage_hit_big", buf)

    # Countdown Tick & Go
    t = t_arr(0.12)
    write_wav("countdown_tick", fm_bell(t, 660.0, 2.0, 1.2, 0.065) * 0.7)

    buf = np.zeros(int(SR * 0.38), dtype=np.float64)
    for i, f in enumerate([659.25, 880.0, 1318.51]):
        nt = t_arr(0.28)
        mix_at(buf, fm_bell(nt, f, 2.0, 1.8, 0.17), i * 0.02, 0.42)
    write_wav("countdown_go", add_shimmer_reverb(buf, 0.25))

    # K.O. explosion
    t = t_arr(0.58)
    boom = pitch_sweep(t, 220, 32, 0.55) * env_exp(t, 0.004, 0.26) * 0.85
    crash = lowpass_simple(rng.standard_normal(len(t)), 1800) * env_exp(t, 0.005, 0.24) * 0.55
    write_wav("ko", boom + crash)

    # Victory fanfare
    buf = np.zeros(int(SR * 0.85), dtype=np.float64)
    for i, f in enumerate([523.25, 659.25, 783.99, 1046.5, 1318.51]):
        nt = t_arr(0.42)
        mix_at(buf, fm_bell(nt, f, 2.0, 1.9, 0.25), i * 0.075, 0.4)
    write_wav("victory", add_shimmer_reverb(buf, 0.32))

    count = len([f for f in os.listdir(OUT_DIR) if f.endswith(".wav")])
    total_kb = sum(os.path.getsize(os.path.join(OUT_DIR, f)) for f in os.listdir(OUT_DIR) if f.endswith(".wav")) / 1024.0
    print(f"Generated {count} WAV SFX files in {OUT_DIR} ({total_kb:.1f} KB total)")


if __name__ == "__main__":
    generate_all()
