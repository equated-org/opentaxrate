import csv
import json
import tempfile
import unittest
from pathlib import Path

from inventory import ARCHIVE, INVENTORY, RESEARCH, ROSTER, refresh


class InventoryTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.dest = self.root / INVENTORY
        self.co = self.dest / "US/CO"
        self.day = RESEARCH / "discovery/us-co/2026-12-23"
        self.write(ROSTER, "state,id,kind,name,county_fips,source_place_fips\n"
                   "CO,1,municipality,Denver,08031,20000\nTX,2,county,Example,48001,\n")
        self.write(ARCHIVE, '{"url":"a","sha256":"v1","file":"old"}\n'
                   '{"url":"a","sha256":"v2","file":"new"}\n')
        self.write(self.day / "record.json", '{"date":"2026-12-23","jurisdiction":"us-co","status":"partial"}')

    def write(self, path, text):
        path = self.root / path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def csv(self, name):
        with (self.co / name).open() as stream:
            return list(csv.DictReader(stream))

    def test_links_and_blind_inputs(self):
        self.write(RESEARCH / "controls-20261223/merged/places/CO.json",
                   '{"cities":[{"name":"Denver","geoid":"place:0820000"}]}')
        self.write(RESEARCH / "runs/tune-20261224/states/CO/separate.json", "unfinished")
        self.write(RESEARCH / "discovery/regional/discovery-remaining/byproduct.jsonl", '{"state":"TX"}')
        self.write(RESEARCH / "discovery/regional/discovery-remaining/report.md", "earlier work")
        self.write(RESEARCH / "evals-private/unknown.json", "invalid")
        refresh(self.root, self.dest)
        self.assertNotIn("evals", (self.dest / "manifest.json").read_text())
        self.assertEqual(self.csv("cities.csv")[0]["geoid"], self.csv("reviews.csv")[0]["geoid"])
        self.assertIn("Provisional", (self.co / "README.md").read_text())
        tx = json.loads((self.dest / "US/TX/manifest.json").read_text())
        self.assertIsNone(tx["date"])
        self.assertIn("discovery-remaining report.md", tx["links"])

    def test_revisions_preserve_cited_edition(self):
        self.write(self.day / "sources.jsonl", '{"id":"s","url":"a","title":"A","status":"reading"}\n'
                   '{"id":"s","url":"a","title":"A","status":"read","sha256":"v2"}')
        self.write(self.day / "provisions.jsonl", '{"id":"p","source_id":"s","source_sha256":"v1",'
                   '"tax_family":"food","jurisdiction":"CO","citation":"1","subject":"drinks"}')
        self.write(self.day / "mappings.jsonl",
                   '{"id":"m","provision_id":"p","dispositions":[{"kind":"missing_fact"}]}')
        refresh(self.root, self.dest)
        self.assertEqual([r["archived_file"] for r in self.csv("sources.csv")], ["new"])
        provision, = self.csv("provisions.csv")
        self.assertEqual(provision["archived_file"], "old")
        self.assertEqual(provision["dispositions"], "missing_fact")
        previous = (self.co / "manifest.json").read_bytes()
        self.write(self.day / "sources.jsonl", "truncated")
        with self.assertRaises(ValueError):
            refresh(self.root, self.dest)
        self.assertEqual(previous, (self.co / "manifest.json").read_bytes())
