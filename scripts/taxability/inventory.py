"""Build the private US research directory. No case files or rule bodies are inputs."""
import argparse
import csv
import json
import os
import re
import tempfile
from collections import defaultdict
from pathlib import Path

RESEARCH = Path("artifacts/taxability/research")
INVENTORY = RESEARCH / "inventory"
ROSTER = RESEARCH / "discovery/autodiscover/roster/roster.csv"
ARCHIVE = Path("artifacts/evidence/raw/manifest.jsonl")
DATE = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]"
REGIONS = ("west", "midwest", "south", "remaining")
GROUPS = {"county": "counties", "municipality": "cities", "township": "townships",
          "special_district": "districts", "school_district": "districts",
          "state": "state", "unincorporated_remainder": "unincorporated"}


def rows(path):
    with path.open() as stream:
        for line in stream:
            if line.strip():
                yield json.loads(line)


def latest(path):
    return {row["id"]: row for row in rows(path)} if path.is_file() else {}


def dump(path, data):
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")


def table(path, fields, records):
    with path.open("w", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(fields.split())
        writer.writerows(records)


def geographic_id(row):
    county = row.get("county_fips", "")
    if row["kind"] == "county" and re.fullmatch(r"\d{5}", county):
        return "county:" + county
    place = row.get("source_place_fips", "")
    if (row["kind"] == "municipality" and re.fullmatch(r"\d{5}", county)
            and re.fullmatch(r"\d{5}", place) and place != "00000"):
        return "place:" + county[:2] + place
    return ""


def locations(out, roster, authorities):
    # Governments and geographic areas are different populations. Keep both IDs.
    groups = defaultdict(list)
    for key in roster.keys() | authorities.keys():
        gov = roster.get(key, {})
        entry = authorities.get(key, {})
        kind = entry.get("kind") or gov["kind"]
        families = entry.get("families") or {}
        groups[GROUPS.get(kind, "other")].append([
            entry.get("name") or gov.get("name"), key, kind, geographic_id(gov) if gov else "",
            gov.get("county_fips"), entry.get("county") or gov.get("county_name"),
            entry.get("active", gov.get("active")), "listed" if entry else "roster_only",
            ", ".join(sorted(families))])
    for name, entries in groups.items():
        table(out / (name + ".csv"), "name id kind geoid county_fips county active discovery families_recorded",
              sorted(entries, key=lambda row: (str(row[0]), row[1])))
    return {k: len(groups[k]) for k in sorted(groups)}


def discovery(folder, out, archive):
    sources = latest(folder / "sources.jsonl")
    provisions = latest(folder / "provisions.jsonl")
    mappings = defaultdict(list)
    for m in latest(folder / "mappings.jsonl").values():
        mappings[m["provision_id"]].append(m)
    def capture(s):
        return archive.get((s.get("url"), s.get("sha256")), "")
    table(out / "sources.csv", "id title status edition url sha256 archived_file",
          ([key, s["title"], s["status"], s.get("edition"), s["url"], s.get("sha256"), capture(s)]
           for key, s in sorted(sources.items())))
    def clauses():
        for key, p in sorted(provisions.items(), key=lambda x: (x[1]["jurisdiction"], x[0])):
            matches = mappings.get(key, [])
            source = sources.get(p["source_id"], {})
            digest = p.get("source_sha256")
            yield [p["jurisdiction"], key, p["tax_family"], p["subject"], p["citation"],
                   p["source_id"], digest, archive.get((source.get("url"), digest), ""),
                   ", ".join(m["id"] for m in matches),
                   ", ".join(sorted({d["kind"] for m in matches for d in m["dispositions"]}))]
    table(out / "provisions.csv",
          "jurisdiction id family subject citation source_id source_sha256 archived_file mapping_ids dispositions",
          clauses())
    return dict(sources=len(sources), archive_matches=sum(bool(capture(s)) for s in sources.values()),
                provisions=len(provisions), without_mapping=len(provisions.keys() - mappings.keys()),
                without_source=sum(p["source_id"] not in sources for p in provisions.values()))


def runs(research, prefix):
    # Include pre-inventory runs without relocating active inputs or frozen suites.
    return sorted(p for base in (research, research / "runs")
                  for p in base.glob(prefix + "-[0-9]*") if p.is_dir())


def state(root, out, st, roster, regions, archive, prefix):
    out.mkdir(parents=True)
    research = root / RESEARCH
    links = {}
    def link(label, path):
        if path.is_file():
            links[label] = str(path.relative_to(root))

    link("Policy", research.parent / "rules" / f"us-{st}.json")
    link("Earlier inventory", research / "discovery/autodiscover/inventory" / f"{st}.csv")
    for region in regions:
        for name in ("report.md", "source-index.json", "byproduct.jsonl"):
            link(region.name + " " + name, region / name)
    base = research / "discovery" / ("us-" + st.lower())
    records = sorted(base.glob(DATE + "/record.json"))
    folder = records[-1].parent if records else base
    record = json.loads(records[-1].read_text()) if records else {}
    if records and (record["date"] != folder.name or record["jurisdiction"].lower() != base.name):
        raise ValueError(f"Record does not match {folder}")
    for f in records:
        link("Record " + f.parent.name, f)
    for name in ("authorities", "sources", "searches", "provisions", "mappings", "targets", "notes"):
        link(name, folder / (name + ".jsonl"))
    counts = locations(out, roster, latest(folder / "authorities.jsonl"))
    evidence = discovery(folder, out, archive)
    reviews = []
    for run in runs(research, "controls"):
        link(run.name + " report", run / f"report-{st}.md")
        link(run.name + " diagnosis", run / f"diagnosis/{st}.json")
        places = run / f"merged/places/{st}.json"
        link(run.name + " places", places)
        if places.is_file():
            for p in json.loads(places.read_text())["cities"]:
                reviews.append([p["name"], p["geoid"], run.name, p.get("status"),
                                ", ".join(p.get("reviewedFamilies", [])), ", ".join(p.get("levies", [])),
                                p.get("url")])
    table(out / "reviews.csv", "name geoid run status reviewed_families levies url", sorted(reviews))
    for run in runs(research, "tune"):
        for name in ("report", "separate"):
            link(f"Provisional {run.name} {name}", run / f"states/{st}/{name}.json")
    for name in ("governments.csv", "discovery.csv"):
        link("Nationwide " + name, research / "discovery/national/national-run/nationwide" / st / name)
    status = record["status"] if records else "no dated discovery record"
    data = dict(state=st, status=status, date=folder.name if records else None,
                next_unit=record.get("next_unit"), authorities=counts, reviews=len(reviews),
                **evidence, links=links)
    dump(out / "manifest.json", data)
    lines = [f"# {st} research", "", f"Discovery status — {status}.", "",
             "## Government roster", "", "A listing alone says nothing about taxing power.", ""]
    lines.extend(f"- [{k}](./{k}.csv) ({v:,})" for k, v in counts.items())
    lines += ["", "## Research and review", "",
              "- [Place reviews](reviews.csv) by geographic ID",
              "- [Documents](sources.csv) by source ID",
              "- [Provisions](provisions.csv) by jurisdiction and source",
              "- [Manifest and next unit](manifest.json)", "",
              "Mappings describe catalog fit. Provisional findings require review before adoption.", ""]
    lines.extend(f"- [{label}](../../{prefix}/{path})" for label, path in links.items())
    (out / "README.md").write_text("\n".join(lines) + "\n")
    return data


def build(root, out, dest):
    prefix = os.path.relpath(root, dest)
    research = root / RESEARCH
    with (root / ROSTER).open() as stream:
        governments = defaultdict(dict)
        for row in csv.DictReader(stream):
            st = row["state"]
            if not re.fullmatch("[A-Z]{2}", st) or row["id"] in governments[st]:
                raise ValueError(f"Invalid state or duplicate government in {st}")
            governments[st][row["id"]] = row
    if not governments:
        raise ValueError("Empty government roster")
    archive = {(a["url"], a["sha256"]): a["file"] for a in rows(root / ARCHIVE) if a.get("sha256")}
    regions = defaultdict(list)
    for name in [*("discovery-" + r for r in REGIONS), "national-east", "national-west"]:
        group = "regional" if name.startswith("discovery-") else "national"
        folder = research / "discovery" / group / name
        if (folder / "byproduct.jsonl").is_file():
            for item in rows(folder / "byproduct.jsonl"):
                regions[item["state"]].append(folder)
        elif name == "national-west" and (folder / "report.md").is_file():
            regions["ID"].append(folder)
    references = [ROSTER, ARCHIVE, Path("docs/maintenance/feeds.json")]
    references += [RESEARCH.parent / "rules" / name for name in
                   ("watch.json", "taxes.json", "areas.json", "local-base-research.json")]
    references += sorted(path.relative_to(root) for path in (research / "discovery").glob("INDEX-*.md"))
    references += [RESEARCH / "discovery/local-layer-sources" / name for name in
                   ("README.md", "home-rule-ordinances.md", "self-administered-levies.md", "statewide-local-files.md")]
    references += [RESEARCH / "README.md", RESEARCH / "runs/history/MOVES.json", RESEARCH / "runs/history/2026-12-24-layout.json"]
    refs = [str(path) for path in references if (root / path).is_file()]
    history = sorted(str(p.relative_to(root)) for parent in (research, research / "runs")
                     if parent.exists() for p in parent.iterdir()
                     if p.name not in {"inventory", "runs", "test", "heldout"} and not p.name.startswith(("evals", "."))
                     and p.is_dir())
    entries = {}
    lines = ["# US taxability research", "",
             "Generated by `python3 scripts/taxability/inventory.py`. Edit the dated inputs and rebuild.",
             "Counts refer to the latest dated record per state. Missing records leave earlier work linked.",
             "Reviews count dated observations. Authorities include candidate governments and county remainders.",
             "A blank archive path means the exact URL and hash were not matched in the capture manifest.",
             "", "| State | Record | Status | Authorities | Reviews | Sources | Provisions |",
             "|---|---|---|---:|---:|---:|---:|"]
    for st, roster in sorted(governments.items()):
        d = state(root, out / "US" / st, st, roster, regions[st], archive, prefix)
        entries[st] = f"US/{st}/manifest.json"
        lines.append(f"| [{st}](US/{st}/README.md) | {d['date'] or '—'} | {d['status']} | "
                     f"{sum(d['authorities'].values()):,} | {d['reviews']:,} | {d['sources']:,} | {d['provisions']:,} |")
    lines += ["", "## Shared references", ""]
    lines.extend(f"- [{path}]({prefix}/{path})" for path in refs)
    lines += ["", "## Research folders", "",
              "Historical links preserve original paths. Start new work under `research/runs/`.", ""]
    lines.extend(f"- [{Path(path).name}]({prefix}/{path}/)" for path in history)
    dump(out / "manifest.json", dict(states=entries, references=refs, folders=history))
    (out / "README.md").write_text("\n".join(lines) + "\n")


def refresh(root, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent, prefix=".inventory-") as directory:
        stage = Path(directory)
        build(root, stage, dest)
        # Replace generated files only. Preserve hand-written notes alongside the index.
        files = sorted(f for f in stage.rglob("*") if f.is_file())
        if dest.exists() and any(dest.iterdir()) and not (dest / "manifest.json").is_file():
            raise ValueError(f"Expected a generated inventory or empty destination at {dest}")
        for f in files:
            target = dest / f.relative_to(stage)
            target.parent.mkdir(parents=True, exist_ok=True)
            os.replace(f, target)


if __name__ == "__main__":
    repo = Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=repo / INVENTORY)
    refresh(repo, parser.parse_args().output)
