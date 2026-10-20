"""Estimate source package bytes with project pack exclusions (before tool minification)."""
import json
from pathlib import Path
root=Path(__file__).resolve().parents[1]
config=json.loads((root/'project.config.json').read_text())
files=[]
for p in (root/'miniprogram').rglob('*'):
    if not p.is_file(): continue
    relative=p.relative_to(root/'miniprogram').as_posix()
    if any(relative==entry['value'] or (entry['type']=='folder' and relative.startswith(entry['value']+'/')) for entry in config['packOptions']['ignore']): continue
    files.append(p)
total=sum(p.stat().st_size for p in files)
print(f'{len(files)} included files, {total:,} bytes ({total/1024:.1f} KiB) before compilation')
assert total < 1.5*1024*1024, 'Source package exceeds 1.5 MiB'
