"""Export compact app copies of generated avatars; retain both original PNGs."""
from pathlib import Path
from PIL import Image
root = Path(__file__).resolve().parents[1]
assets = root / 'miniprogram/images/pair'
for kind in ['pig', 'rabbit']:
    source = assets / f'{kind}.png'
    target = assets / f'{kind}-small.png'
    with Image.open(source) as image:
        small = image.convert('RGBA').resize((256, 256), Image.Resampling.LANCZOS)
        small.save(target, format='PNG', optimize=True)
    print(f'{target.relative_to(root)}: {source.stat().st_size:,} -> {target.stat().st_size:,} bytes')
