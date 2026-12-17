"""App-Icons (Handball auf blauem Grund) als PNG nach frontend/public schreiben – ohne Bildbibliothek.

Aufruf: backend/.venv/Scripts/python.exe frontend/scripts/make_icons.py
"""
import struct
import zlib
from pathlib import Path

import numpy as np

OUT = Path(__file__).resolve().parents[1] / "public"
BLUE = np.array([0x24, 0x58, 0xD6], float)
WHITE = np.array([255, 255, 255], float)
SS = 4  # Kantenglättung durch Überabtastung


def _png(path: Path, rgb: np.ndarray) -> None:
    h, w, _ = rgb.shape
    raw = b"".join(b"\x00" + rgb[y].astype(np.uint8).tobytes() for y in range(h))

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
                     + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def icon(size: int, ball: float = 0.34) -> np.ndarray:
    """ball: Radius des Balls relativ zur Kantenlänge (kleiner = mehr Rand, für „maskable“)."""
    n = size * SS
    y, x = (np.mgrid[0:n, 0:n] + 0.5) / n
    cx, cy, r = 0.5, 0.5, ball
    d = np.hypot(x - cx, y - cy)
    inside = d <= r
    w = 0.022 * ball / 0.34  # Nahtbreite
    # Nähte: zwei seitliche Bögen und ein waagrechter Bogen, wie bei einem Handball
    seams = (np.abs(np.hypot(x - (cx + 1.25 * r), y - cy) - 0.95 * r) < w) \
        | (np.abs(np.hypot(x - (cx - 1.25 * r), y - cy) - 0.95 * r) < w) \
        | (np.abs(np.hypot(x - cx, y - (cy + 1.6 * r)) - 1.35 * r) < w)
    img = np.empty((n, n, 3))
    img[:] = BLUE
    img[inside] = WHITE
    img[inside & seams] = BLUE
    return img.reshape(size, SS, size, SS, 3).mean(axis=(1, 3)).round()


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    for name, size, ball in [("apple-touch-icon.png", 180, 0.34), ("icon-192.png", 192, 0.34), ("icon-512.png", 512, 0.34),
                             ("icon-maskable-512.png", 512, 0.27), ("favicon-32.png", 32, 0.4)]:
        _png(OUT / name, icon(size, ball))
        print("geschrieben:", OUT / name)
