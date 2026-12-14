import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

p = argparse.ArgumentParser(description='Extract one OCG/vector page using the embedded white-model extractor')
p.add_argument('pdf', type=Path)
p.add_argument('out', type=Path)
p.add_argument('--page', type=int, default=1)
a = p.parse_args()
if a.page < 1:
    p.error('--page must be at least 1')
if a.out.suffix.lower() != '.json' or a.out.resolve() == a.pdf.resolve():
    p.error('Choose a separate .json output file.')
extractor = Path(__file__).with_name('extract_pdf_vectors.py')

def sha(file):
    h = hashlib.sha256()
    with file.open('rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()

stamp = a.out.with_suffix('.cache.json')
key = dict(pdf=sha(a.pdf), page=a.page, extractor=sha(extractor))
cached = False
if a.out.is_file() and stamp.is_file():
    try:
        saved = json.loads(stamp.read_text(encoding='utf-8'))
        cached = saved == {**key, 'vectors': sha(a.out)}
    except (OSError, ValueError):
        pass
if not cached:
    a.out.parent.mkdir(parents=True, exist_ok=True)
    # Inherit the project directory permissions. Windows Python creates private
    # 0700 temp directories that can block an otherwise authorised child process.
    with tempfile.NamedTemporaryFile(dir=a.out.parent, suffix='.json', delete=False) as temp:
        target = Path(temp.name)
    try:
        result = subprocess.run([sys.executable, str(extractor), str(a.pdf), str(target), '--page', str(a.page)],
                                capture_output=True, encoding='utf-8', errors='replace')
        if result.returncode:
            sys.exit((result.stderr or result.stdout)[-1200:])
        target.replace(a.out)
    finally:
        target.unlink(missing_ok=True)
    stamp.write_text(json.dumps({**key, 'vectors': sha(a.out)}, separators=(',', ':')) + '\n', encoding='utf-8')
vectors = json.loads(a.out.read_text(encoding='utf-8'))
layers = {name: {k: len(v.get(k, [])) for k in ('s', 'f', 'p')} for name, v in vectors['layers'].items()}
layers = dict(sorted(layers.items(), key=lambda p: sum(p[1].values()), reverse=True))
usable = any(name != '_default' and sum(counts.values()) for name, counts in layers.items())
print(json.dumps(dict(output=str(a.out), cached=cached, page=a.page, box=vectors['box'], rotation=vectors['rotation'],
                      hasNamedVectorLayers=usable, layerCount=len(layers), layers=dict(list(layers.items())[:25])), ensure_ascii=False))
if not usable:
    sys.exit(2)
