"""Makes the light copies of the animated emojis: python -I build.py [every]
Source: Noto Animated Emoji by Google, CC BY 4.0. Writes <code>.webp beside this file (needs Pillow)."""
import io, sys, urllib.request
from pathlib import Path
from PIL import Image

CODES = "1f602 1f389 1f525 1f44f 1f680 1f605 1f62d 1f92f 1f624 1f44d 1f64c 2764_fe0f".split()
SIZE, QUALITY = 112, 60  # drawn at 56 pt, so twice that
OUT = Path(__file__).resolve().parent

def frames_of(raw):
    im = Image.open(io.BytesIO(raw))
    for i in range(im.n_frames):
        im.seek(i)
        im.load()
        yield im.convert("RGBA").resize((SIZE, SIZE), Image.LANCZOS), im.info.get("duration", 30)

def main():
    every = int(sys.argv[1]) if len(sys.argv) > 1 else 1
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else OUT
    out.mkdir(parents=True, exist_ok=True)
    total = 0
    for code in CODES:
        url = f"https://fonts.gstatic.com/s/e/notoemoji/latest/{code}/512.webp"
        got = list(frames_of(urllib.request.urlopen(url, timeout=60).read()))
        pics = [p for p, _ in got[::every]]
        times = [sum(t for _, t in got[i:i + every]) for i in range(0, len(got), every)]
        path = out / f"{code}.webp"
        pics[0].save(path, save_all=True, append_images=pics[1:], duration=times, loop=0, quality=QUALITY, alpha_quality=80, method=6, minimize_size=True)
        total += path.stat().st_size
        print(code, len(pics), "frames", path.stat().st_size // 1024, "KB")
    print("total", total // 1024, "KB")

if __name__ == "__main__":
    main()