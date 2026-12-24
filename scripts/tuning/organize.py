"""Materialize private, standalone state folders without changing the scoring inputs."""
import csv
import json
import re
import shutil
import tempfile
from collections import defaultdict
from pathlib import Path


def group(rows, field):
    groups = defaultdict(list)
    for row in rows:
        state = row[field]
        if not re.fullmatch("[A-Z]{2}", state):
            raise ValueError("Invalid jurisdiction in " + field)
        groups[state].append(row)
    return groups


def general(bench, config, add):
    # r3 mixes members of both folds. Keep it and smoke fixtures outside the sets.
    splits = {
        "dev": config["dev"] + config["history"]["dev"] + config["typos"]["dev"],
        "test": config["eval"] + config["history"]["eval"],
    }
    assigned = set(splits["dev"] + splits["test"])
    for fold, extra in (("dev", "r5-dev"), ("test", "r4-test"), ("test", "r5-test")):
        if extra not in assigned:
            splits[fold].append(extra)
    if set(splits["dev"]).intersection(splits["test"]):
        raise ValueError("Address split assigned to both dev and test")

    for fold, names in splits.items():
        for name in names:
            if not re.fullmatch(r"[A-Za-z0-9_-]+", name):
                raise ValueError("Invalid address split name")
            folder = name if name in assigned else "supplemental/" + name
            path = bench / "pool/sets" / name / "cases.csv"
            if path.exists():
                with path.open(newline="") as stream:
                    reader = csv.DictReader(stream)
                    for state, rows in group(reader, "state").items():
                        dest = add(fold, "general", state, folder + "/cases.csv", path, len(rows))
                        with dest.open("w", newline="") as output:
                            writer = csv.DictWriter(output, reader.fieldnames)
                            writer.writeheader()
                            writer.writerows(rows)
            path = bench / "pool/answers" / name / "official.jsonl"
            if path.exists():
                # Preserve each original line, including precision and the oracle payload.
                lines = defaultdict(list)
                with path.open("rb") as stream:
                    for line in stream:
                        if line.strip():
                            lines[json.loads(line)["state"]].append(line)
                for state, rows in lines.items():
                    dest = add(fold, "general", state, folder + "/official.jsonl", path, len(rows))
                    dest.write_bytes(b"".join(rows))

    for path in (bench / "cases").glob("[A-Z][A-Z].csv"):
        for source in (path, path.with_suffix(".md")):
            if source.is_file():
                dest = add("dev", "general", path.stem, "original/" + source.name, source)
                shutil.copyfile(source, dest)

    for state in config["boundary"]:
        for name in ("points.csv", "official.jsonl"):
            source = bench / "boundary" / state / name
            if source.is_file():
                shutil.copyfile(source, add("dev", "general", state, "boundary/" + name, source))


def taxability(research, add):
    # A complete private installation must not silently lose a suite on refresh.
    # Smaller stand-alone sample installs do not have the inventory.
    required = (research / "inventory").is_dir()

    def inputs(path):
        if required and not path.exists():
            raise ValueError(f"Missing benchmark input {path}")
        return path

    suites = {
        "products": "benchmarks/agency/evals", "attributes": "benchmarks/dev/attributes-dev", "local": "benchmarks/dev/local-layer-cases",
        "examples": "benchmarks/dev/examples-2026-12", "followup": "benchmarks/dev/examples-followup",
        "rates": "benchmarks/suites/additional-taxes/cases", "components": "benchmarks/suites/additional-taxes/components",
        "sweep": "benchmarks/suites/round1/sweep-dev", "probes": "benchmarks/suites/preflight80/probes",
        "regression": "benchmarks/suites/preflight80/checks", "water": "benchmarks/suites/independent-in-pa/release-checks",
    }
    for suite, folder in suites.items():
        directory = inputs(research / folder)
        paths = list(directory.glob("*.json"))
        if suite == "products":
            for layer in ("dev", "dev2", "dev3", "districts"):
                paths.extend((directory / layer).glob("*.json"))
        for path in sorted(paths):
            name = suite + "/" + "-".join(path.relative_to(directory).parts)
            for state, rows in group(json.loads(path.read_text()), "place").items():
                dest = add("dev", "taxability", state, name, path, len(rows))
                dest.write_text(json.dumps(rows, indent=2, ensure_ascii=False) + "\n")

    # Private state files can be placed by filename without inspecting sale labels.
    for suite, folder in (("products", "benchmarks/heldout/evals-holdout"), ("attributes", "benchmarks/heldout/evals-attributes")):
        for path in sorted(inputs(research / folder).glob("*.json")):
            match = re.fullmatch(r"(?:(?:ca|us)-)?([a-zA-Z]{2})", path.stem)
            if not match:
                raise ValueError("Unrecognized private case file " + path.name)
            dest = add("test", "taxability", match[1].upper(), suite + "/" + path.name, path)
            shutil.copyfile(path, dest)

    # The active suite has one copy per state. The CSV indexes point to JSONL lines.
    for fold in ("dev", "test"):
        suites = [("benchmarks/suites/large-refresh/frozen/combined", "sales"), ("benchmarks/suites/large-refresh/frozen/components", "sales-parts")]
        if fold == "dev":
            suites.append(("benchmarks/suites/final-dev/wave/frozen", "sales-national"))
        for folder, suite in suites:
            source = inputs(research / folder / fold)
            for path in sorted(source.glob("[A-Z][A-Z].jsonl")):
                for file in (path, path.with_suffix(".csv")):
                    with file.open("rb") as stream:
                        count = sum(bool(line.strip()) for line in stream) - int(file.suffix == ".csv")
                    dest = add(fold, "taxability", path.stem, f"{suite}/{file.name}", file, count)
                    shutil.copyfile(file, dest)

    cities = research / "benchmarks/suites/city-eval"
    source_cases = research / "benchmarks/suites/source-round3"
    for fold, suite, folder in [
        ("dev", "cities", cities / "cases-dev-relabel"),
        ("test", "cities", cities / "evals-cities-relabel"),
        ("dev", "final-rate", research / "discovery/autodiscover/frozen/dev"),
        ("test", "final-rate", research / "discovery/autodiscover/frozen/test"),
        ("dev", "caller", research / "benchmarks/dev/caller-dev/dev"),
        ("dev", "caller-replay", research / "benchmarks/dev/caller-dev/replay"),
        ("dev", "source-cases", source_cases / "frozen/dev"),
        ("test", "source-cases", source_cases / "frozen/heldout"),
        ("dev", "source-variants", source_cases / "tuned/dev"),
        ("dev", "pilot", research / "benchmarks/suites/independent-in-pa/frozen/cases-dev"),
        *(("dev", f"edge-{k}", cities / "cases-edge" / k) for k in ("seller", "conflict", "levies")),
    ]:
        for path in sorted(inputs(folder).glob("[A-Z][A-Z].jsonl")):
            with path.open("rb") as stream:
                count = sum(bool(line.strip()) for line in stream)
            dest = add(fold, "taxability", path.stem, f"{suite}/{path.name}", path, count)
            shutil.copyfile(path, dest)

    sample = research / "benchmarks/dev/addresses-1000/addresses.json"
    if inputs(sample).is_file():
        for state, rows in group(json.loads(sample.read_text()), "state").items():
            dest = add("dev", "taxability", state, "sample/addresses.json", sample, len(rows))
            dest.write_text(json.dumps(rows, indent=2) + "\n")
    for path in inputs(research / "benchmarks/suites/regions/sources").glob("nc-[0-9]*.json"):
        for source in (path, path.with_suffix(".meta")):
            if source.exists():
                shutil.copyfile(source, add("dev", "taxability", "NC", "wake/" + source.name, source))


def build(root, out):
    config = json.loads((root / "bench/benchmark.json").read_text())
    entries = []
    states = defaultdict(set)

    def add(fold, track, state, name, source, count=None):
        if not re.fullmatch("[A-Z]{2}", state):
            raise ValueError("Invalid jurisdiction in " + source.name)
        dest = out / fold / track / state / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        if dest.exists():
            raise ValueError("Conflicting output " + name)
        entries.append(dict(file=str(dest.relative_to(out)), rows=count, source=str(source.relative_to(root))))
        states[fold, track].add(state)
        return dest

    general(root / "artifacts/bench", config, add)
    taxability(root / "artifacts/taxability/research", add)
    if not entries:
        raise ValueError("No benchmark inputs installed")

    lines = ["# Private benchmarks", "",
             "Use dev for tuning. Reserve test for final scoring. Keep both folders private.",
             "General contains original addresses and official rates grouped by split. "
             "Supplemental splits stay outside the pinned benchmark. Taxability contains "
             "product and location cases. Run one suite at a time. Edge cases overlap cities.",
             "", "Use sales for combined rates. Keep sales-parts and the dev-only sales-national checks separate. "
             "Each state CSV maps products and jurisdictions to one-based JSONL lines. "
             "A single request can occur in multiple jurisdictions. Reserve test for release scoring.",
             "", "The older final-rate, cities and caller suites are independent baselines.",
             "", "Source cases pair agency statements with sale facts. Source variants reuse development IDs to compare more specific inputs. Score separately.",
             "", "Rebuild with `pnpm bench organize`. Edit the sources listed in `manifest.json`.",
             "", "| State or province | Dev general | Dev taxability | Test general | Test taxability |",
             "|---|---|---|---|---|"]
    for state in sorted(set.union(*states.values())):
        cells = [state]
        for fold in ("dev", "test"):
            for track in ("general", "taxability"):
                path = f"{fold}/{track}/{state}"
                cells.append(f"[{state}]({path}/)" if state in states[fold, track] else "—")
        lines.append("| " + " | ".join(cells) + " |")
    (out / "README.md").write_text("\n".join(lines) + "\n")
    (out / "manifest.json").write_text(json.dumps(sorted(entries, key=lambda e: e["file"]), indent=2) + "\n")


def main(root):
    target = root / "artifacts/bench/sets"
    marker = ".generated-by-bench"
    if target.is_symlink() or (target.exists() and not (target / marker).is_file()):
        raise ValueError(f"Refusing to replace unmanaged directory {target}")
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        stage = Path(tmp) / "new"
        stage.mkdir(mode=0o700)
        build(root, stage)
        (stage / marker).touch()
        old = Path(tmp) / "old"
        if target.exists():
            target.rename(old)
        try:
            stage.rename(target)
        except OSError:
            if old.exists():
                old.rename(target)
            raise
    print(target / "README.md")


if __name__ == "__main__":
    main(Path.cwd())
