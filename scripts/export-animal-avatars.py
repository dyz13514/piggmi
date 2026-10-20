"""Export the generated animal originals as compact, transparent 160px PNGs.

The original pig/rabbit exports remain untouched. Run from the project root.
"""
from pathlib import Path
import json
from PIL import Image

root = Path(__file__).resolve().parents[1]
source_root = root / 'assets/avatars'
manifest = json.loads((source_root / 'manifest.json').read_text())
output = root / 'miniprogram/images/pair'
for item in manifest['images']:
    source = source_root / item['source']
    target = output / f"{item['id']}-small.png"
    with Image.open(source) as original:
        small = original.convert('RGBA').resize((160, 160), Image.Resampling.LANCZOS)
        # Keep RGBA color gradients and alpha; 160px covers the picker at 3x density.
        small.save(target, optimize=True)
    print(f'{item["id"]}: {target.stat().st_size:,} bytes')
