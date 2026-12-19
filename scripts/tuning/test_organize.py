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
        self.view = self.root / "artifacts/sets"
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
        self.write(base + "evals/us.json", '[{"place":"PA"},{"place":"IN"}]')
        self.write(base + "evals-holdout/us-in.json", "private bytes")
        self.write("artifacts/bench/pool/sets/b/cases.csv", "state,street\nIN,X\nPA,Y\n")
        label = '{"state":"IN","rate":0.0700}\n'
        self.write("artifacts/bench/pool/answers/b/official.jsonl", label + '{"state":"PA"}\n')
        city = self.write(base + "city-eval/cases-dev-relabel/IN.jsonl", "{}\n")
        self.write(base + "city-eval/evals-cities-relabel/IN.jsonl", "private city\n")
        self.write(base + "evals-cities/IN.jsonl", "old labels")
        main(self.root)
        dev = self.view / "dev"
        test = self.view / "test"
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
        self.write("artifacts/taxability/research/evals/us.json", '[{"place":"../"}]')
        with self.assertRaises(ValueError):
            main(self.root)
        self.assertEqual(before, (self.view / "manifest.json").read_bytes())

    def test_preserves_unmanaged_files(self):
        path = self.write("artifacts/sets/notes", "keep")
        with self.assertRaises(ValueError):
            main(self.root)
        self.assertEqual(path.read_text(), "keep")


if __name__ == "__main__":
    unittest.main()
