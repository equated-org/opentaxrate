"""Normalize a private backup in an isolated restore directory before copying it."""
import json
from pathlib import Path
import sys

LAYOUT = json.loads(Path(__file__).with_name("research-layout.json").read_text())
PREFIX = "artifacts/taxability/research/"


def normalize(root, manifest=None):
    # Only rename whole roots. Never descend into private case folders.
    pending = [(root / old, root / new) for old, new in LAYOUT.items()
               if (root / old).exists()]
    for src, dest in pending:
        if src.is_symlink() or dest.exists() or dest.is_symlink() or not dest.resolve().is_relative_to(root.resolve()):
            raise ValueError(f"Conflicting restored paths: {src}, {dest}")
    for src, dest in pending:
        dest.parent.mkdir(parents=True, exist_ok=True)
        src.rename(dest)

    if manifest and manifest.is_file():
        entries = json.loads(manifest.read_text())
        changed = False
        for entry in entries:
            source = entry["source"]
            if source.startswith(PREFIX):
                folder, sep, rest = source[len(PREFIX):].partition("/")
                if folder in LAYOUT:
                    entry["source"] = PREFIX + LAYOUT[folder] + sep + rest
                    changed = True
        if changed:
            manifest.write_text(json.dumps(entries, indent=2) + "\n")


if __name__ == "__main__":
    normalize(Path(sys.argv[1]), Path(sys.argv[2]) if len(sys.argv) > 2 else None)
