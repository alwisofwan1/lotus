#!/usr/bin/env python3
"""Synthesises Pocket's click cues (DESIGN.md §7) into android res/raw.

Soft, dry, mechanical: a short noise transient plus a decaying body. 35-140 ms,
peak -6 dBFS, every body above 500 Hz: a phone speaker plays almost nothing lower,
so the first set (100-240 Hz) played on the device and was not heard.
Mono 16-bit 44.1 kHz. Stdlib only, seeded, so a rerun is byte-identical.

Run: python3 tool/make_cues.py
"""
import math
import os
import random
import struct
import wave

RATE = 44100
PEAK = 10 ** (-6 / 20)
OUT = os.path.join(os.path.dirname(__file__), '..', 'android', 'app', 'src', 'main', 'res', 'raw')


def silence(ms):
    return [0.0] * int(RATE * ms / 1000)


def click(ms, bright, rng):
    """Filtered noise burst: the key's contact. Higher [bright] keeps more highs."""
    n = int(RATE * ms / 1000)
    out, low = [], 0.0
    for i in range(n):
        low += (rng.uniform(-1, 1) - low) * bright
        out.append(low * math.exp(-i / (n / 5)))
    return out


def thock(ms, f0, f1, rng):
    """Decaying sine body with a pitch glide from f0 to f1: the key bottoming out."""
    n = int(RATE * ms / 1000)
    out, phase = [], 0.0
    for i in range(n):
        f = f0 + (f1 - f0) * i / n
        phase += 2 * math.pi * f / RATE
        out.append(math.sin(phase) * math.exp(-i / (n / 4)))
    return mix(out, [s * 0.35 for s in click(min(ms, 12), 0.5, rng)])


def bloop(ms, f0, f1, rng):
    """Cozy sheet sound, from the mockup's `drop` and `air` voices: a round sine that glides
    f0 -> f1 under a sin(pi*t) swell, an octave above and below for warmth, a breath of
    swept noise, and a small soft room. No click, so it starts and stops smooth."""
    n = int(RATE * ms / 1000)
    out, ph, bp, lp = [], 0.0, 0.0, 0.0
    for i in range(n):
        t = i / n
        f = f0 * (f1 / f0) ** (t ** 0.6)
        ph += 2 * math.pi * f / RATE
        swell = math.sin(math.pi * t) * math.exp(-t * 2)
        body = math.sin(ph) + 0.22 * math.sin(2 * ph) + 0.3 * math.sin(ph / 2)
        fc = min(f * 2.2, 6000)
        w = 2 * math.sin(math.pi * fc / RATE)
        hp = rng.uniform(-1, 1) - lp - 0.35 * bp
        bp += w * hp
        lp += w * bp
        breath = bp * 0.6 * math.sin(math.pi * t) ** 1.6
        out.append(body * swell + 0.12 * breath)
    return soften(room(out, wet=0.12), 0.45)


def room(dry, wet):
    """The mockup's small soft room: four damped combs and one allpass (Schroeder)."""
    combs = [[int(d * 0.7), [0.0] * int(d * 0.7), 0, 0.0] for d in (1116, 1188, 1277, 1356)]
    ap, api = [0.0] * 225, 0
    out = []
    for x in dry:
        r = 0.0
        for c in combs:
            y = c[1][c[2]]
            c[3] = y * 0.55 + c[3] * 0.45
            c[1][c[2]] = x * 0.25 + c[3] * 0.7
            c[2] = (c[2] + 1) % c[0]
            r += y
        a = ap[api]
        y2 = -r * 0.5 + a
        ap[api] = r + a * 0.5
        api = (api + 1) % 225
        out.append(x + wet * y2)
    return out


def soften(samples, a):
    """One-pole low-pass: rolls off the top so nothing is sharp."""
    y, out = 0.0, []
    for x in samples:
        y += a * (x - y)
        out.append(y)
    return out


def mix(a, b, at_ms=0, gain=1.0):
    start = int(RATE * at_ms / 1000)
    out = a + [0.0] * max(0, start + len(b) - len(a))
    for i, s in enumerate(b):
        out[start + i] += s * gain
    return out


def finish(samples):
    fade = int(RATE * 0.002)
    for i in range(min(fade, len(samples))):
        samples[i] *= i / fade
        samples[-1 - i] *= i / fade
    top = max(abs(s) for s in samples) or 1.0
    return [s / top * PEAK for s in samples]


def cues():
    rng = random.Random(333)
    yield 'cue_tap', click(35, 0.6, rng)
    yield 'cue_select', mix(click(14, 0.45, rng), thock(60, 900, 780, rng), gain=0.8)
    press = thock(45, 950, 820, rng)
    yield 'cue_toggle', mix(press, mix(click(10, 0.7, rng), thock(35, 1250, 1200, rng), gain=0.5), at_ms=70, gain=0.6)
    # C5 and G5, C-major pentatonic as in the mockup, so an overlap still agrees.
    yield 'cue_sheet_open', bloop(140, 523.25, 783.99, rng)
    yield 'cue_sheet_close', bloop(130, 783.99, 523.25, rng)
    first = mix(click(10, 0.55, rng), thock(40, 1100, 1100, rng), gain=0.5)
    second = mix(click(10, 0.65, rng), thock(40, 1650, 1650, rng), gain=0.5)
    yield 'cue_send', mix(first, second, at_ms=45)
    yield 'cue_done', mix(thock(110, 620, 520, rng), click(12, 0.8, rng), at_ms=85, gain=0.5)


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, samples in cues():
        with wave.open(os.path.join(OUT, name + '.wav'), 'wb') as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(RATE)
            w.writeframes(b''.join(struct.pack('<h', int(s * 32767)) for s in finish(samples)))
        print(f'{name}: {len(samples) * 1000 // RATE} ms')


if __name__ == '__main__':
    main()
