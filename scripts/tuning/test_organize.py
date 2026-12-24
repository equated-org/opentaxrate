import json
import tempfile
import unittest
from pathlib import Path

from organize import main


class StateIndexTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.view = self.root / "artifacts/bench/sets"
        self.write("bench/benchmark.json", json.dumps({
            "dev": ["a"], "eval": ["b"], "history": {"dev": [], "eval": []},
            "typos": {"dev": []}, "boundary": []
        }))
        self.write("artifacts/bench/pool/sets/a/cases.csv", 'state,street\nIN,"A, B"\nPA,C\n')

    def write(self, name, text):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        return path

    def test_standalone_folds_and_state_partition(self):
        base = "artifacts/taxability/research/"
        self.write(base + "benchmarks/agency/evals/us.json", '[{"place":"PA"},{"place":"IN"}]')
        self.write(base + "benchmarks/heldout/evals-holdout/us-in.json", "private bytes")
        self.write("artifacts/bench/pool/sets/b/cases.csv", "state,street\nIN,X\nPA,Y\n")
        label = '{"state":"IN","rate":0.0700}\n'
        self.write("artifacts/bench/pool/answers/b/official.jsonl", label + '{"state":"PA"}\n')
        self.write(base + "discovery/autodiscover/frozen/dev/IN.jsonl", "development rate\n")
        self.write(base + "discovery/autodiscover/frozen/test/IN.jsonl", "reserved rate\n")
        self.write(base + "benchmarks/dev/caller-dev/dev/IN.jsonl", "new sale\n")
        self.write(base + "benchmarks/dev/caller-dev/replay/IN.jsonl", "old sale\n")
        city = self.write(base + "benchmarks/suites/city-eval/cases-dev-relabel/IN.jsonl", "{}\n")
        self.write(base + "benchmarks/suites/city-eval/evals-cities-relabel/IN.jsonl", "private city\n")
        self.write(base + "benchmarks/heldout/evals-cities/IN.jsonl", "old labels")
        main(self.root)
        dev = self.view / "dev"
        test = self.view / "test"
        self.assertEqual((dev / "taxability/IN/final-rate/IN.jsonl").read_text(), "development rate\n")
        self.assertEqual((test / "taxability/IN/final-rate/IN.jsonl").read_text(), "reserved rate\n")
        self.assertEqual((dev / "taxability/IN/caller/IN.jsonl").read_text(), "new sale\n")
        self.assertEqual((dev / "taxability/IN/caller-replay/IN.jsonl").read_text(), "old sale\n")
        self.assertFalse((test / "taxability/IN/caller").exists())
        self.assertEqual((dev / "general/IN/a/cases.csv").read_text(), 'state,street\nIN,"A, B"\n')
        self.assertEqual((test / "general/IN/b/cases.csv").read_text(), "state,street\nIN,X\n")
        self.assertEqual((test / "general/IN/b/official.jsonl").read_text(), label)
        self.assertFalse((dev / "general/IN/b").exists())
        self.assertFalse((test / "general/IN/a").exists())
        self.assertEqual(json.loads((dev / "taxability/IN/products/us.json").read_text()), [{"place": "IN"}])
        self.assertEqual((test / "taxability/IN/products/us-in.json").read_text(), "private bytes")
        self.assertEqual((test / "taxability/IN/cities/IN.jsonl").read_text(), "private city\n")
        self.assertFalse(any(p.is_symlink() for p in self.view.rglob("*")))
        city.unlink()
        self.assertEqual((dev / "taxability/IN/cities/IN.jsonl").read_text(), "{}\n")
        main(self.root)
        self.assertFalse((dev / "taxability/IN/cities/IN.jsonl").exists())

    def test_keeps_source_cases_and_input_variants_separate(self):
        base = "artifacts/taxability/research/benchmarks/suites/source-round3/"
        for folder in ("frozen/dev", "tuned/dev", "frozen/heldout"):
            self.write(base + folder + "/UT.jsonl", folder + "\n")
        main(self.root)
        for fold, suite, source in [("dev", "source-cases", "frozen/dev"),
                                    ("dev", "source-variants", "tuned/dev"),
                                    ("test", "source-cases", "frozen/heldout")]:
            path = self.view / fold / "taxability/UT" / suite / "UT.jsonl"
            self.assertEqual(path.read_text(), source + "\n")
        self.assertFalse((self.view / "test/taxability/UT/source-variants").exists())

    def test_national_wave_is_dev_only(self):
        path = "artifacts/taxability/research/benchmarks/suites/final-dev/wave/frozen/dev/UT"
        self.write(path+".jsonl", "one\n")
        self.write(path+".csv", "product,lines\nwater,1\n")
        main(self.root)
        folder = "taxability/UT/sales-national"
        self.assertTrue((self.view/"dev"/folder/"UT.csv").exists())
        self.assertFalse((self.view/"test"/folder).exists())

    def test_sales_preserves_the_index_and_fold(self):
        for fold in ("dev", "test"):
            base = f"artifacts/taxability/research/benchmarks/suites/large-refresh/frozen/combined/{fold}/OH"
            self.write(base + ".jsonl", fold + "\n")
            self.write(base + ".csv", "product,lines\nwater,1\n")
        main(self.root)
        for fold in ("dev", "test"):
            folder = self.view/fold/"taxability/OH/sales"
            self.assertEqual((folder/"OH.jsonl").read_text(), fold + "\n")
            self.assertEqual((folder/"OH.csv").read_text(), "product,lines\nwater,1\n")

    def test_rejects_overlapping_splits(self):
        config = self.root / "bench/benchmark.json"
        data = json.loads(config.read_text())
        data["eval"].append("a")
        config.write_text(json.dumps(data))
        with self.assertRaises(ValueError):
            main(self.root)

    def test_failed_refresh_keeps_previous_index(self):
        main(self.root)
        before = (self.view / "manifest.json").read_bytes()
        self.write("artifacts/taxability/research/benchmarks/agency/evals/us.json", '[{"place":"../"}]')
        with self.assertRaises(ValueError):
            main(self.root)
        self.assertEqual(before, (self.view / "manifest.json").read_bytes())

    def test_missing_input_in_full_layout_preserves_view(self):
        main(self.root)
        before = (self.view / "manifest.json").read_bytes()
        (self.root / "artifacts/taxability/research/inventory").mkdir(parents=True)
        with self.assertRaisesRegex(ValueError, "Missing benchmark input"):
            main(self.root)
        self.assertEqual(before, (self.view / "manifest.json").read_bytes())

    def test_preserves_unmanaged_files(self):
        path = self.write("artifacts/bench/sets/notes", "keep")
        with self.assertRaises(ValueError):
            main(self.root)
        self.assertEqual(path.read_text(), "keep")


if __name__ == "__main__":
    unittest.main()
