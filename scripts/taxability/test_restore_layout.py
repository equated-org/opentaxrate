import json
from pathlib import Path
import tempfile
import unittest

from restore_layout import PREFIX, normalize


class RestoreTest(unittest.TestCase):
    def test_exact_segments_and_idempotence(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            old = ["evals", "evals-holdout", "evals-cities", "coverage-plan"]
            for name in old:
                (root / name).mkdir()
            manifest = root / "manifest.json"
            rows = [{"source": PREFIX + name + "/a", "rows": 7} for name in old]
            rows.append({"source": "artifacts/bench/coverage/file", "rows": None})
            manifest.write_text(json.dumps(rows))
            normalize(root, manifest)
            normalize(root, manifest)
            updated = json.loads(manifest.read_text())
            for name, row in zip(["benchmarks/agency/evals", "benchmarks/heldout/evals-holdout",
                                  "benchmarks/heldout/evals-cities", "coverage-plan"], updated):
                self.assertTrue((root / name).is_dir())
                self.assertEqual(row, {"source": PREFIX + name + "/a", "rows": 7})
            self.assertEqual(updated[-1], rows[-1])

    def test_conflicts_stop_before_move(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ["caller-dev", "city-eval", "benchmarks/suites/city-eval"]:
                (root / name).mkdir(parents=True)
            with self.assertRaises(ValueError):
                normalize(root)
            self.assertTrue((root / "caller-dev").exists())
