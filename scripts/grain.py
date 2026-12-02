from pathlib import Path
from random import Random

from PIL import Image

# Analog grain uses its own deterministic texture. Audio response comes from the FFT.
rng = Random(117)
texture = Image.new("RGBA", (256, 256))
texture.putdata([
    (236, 215, 194, rng.randrange(0, 205)) if rng.randrange(2) else (30, 22, 24, rng.randrange(0, 214))
    for _ in range(256 * 256)
])
texture.save(Path(__file__).resolve().parents[1] / "src" / "assets" / "grain.png")

