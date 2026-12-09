"""Check this audit's traceability, links and sanitized evidence inventory."""
from pathlib import Path
import hashlib
import json
import re

root = Path(__file__).resolve().parent.parent
repo = root.parents[3]
requirements = (root / 'requirements.md').read_text()
pattern = r'\b(?:REQ|BR|VAL|SEC|NFR|OBS|MIG)-\d{3}\b'
ids = set(re.findall(pattern, requirements))
assert len(ids) == 42, f'Expected 42 requirements, found {len(ids)}'
for name in ['design.md', 'tasks.md', 'verification.md']:
    found = set(re.findall(pattern, (root / name).read_text()))
    assert ids <= found, f'{name}: missing {sorted(ids - found)}'

for path in root.rglob('*.md'):
    for target in re.findall(r'\]\(([^)]+)\)', path.read_text()):
        if '://' in target or target.startswith('#'):
            continue
        target = target.split('#')[0]
        assert (path.parent / target).exists(), f'{path.name}: broken link {target}'

manifest = json.loads((root / 'evidence/source-manifest.json').read_text())
assert len(manifest) == 43
assert [row['path'] for row in manifest if not row['same']] == ['application/models/Reports_model.php']
source = repo / 'legacy/tokonew.kkisitb2.id'
for row in manifest:
    local = source / row['path']
    assert local.exists(), f'Ignored legacy source required for hash verification: {local}'
    assert hashlib.sha256(local.read_bytes()).hexdigest() == row['local_sha256'], f'Local source drift: {local}'

for name in ['readonly-results.json', 'runtime-results.json', 'schema-metadata.json']:
    json.loads((root / 'evidence' / name).read_text())

print(f'PASS: {len(ids)} requirements covered in design/tasks/verification; local links valid; 43 source hashes and evidence JSON checked.')
