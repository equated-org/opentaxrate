/**
 * Where a run's working data lives. No module links to a folder of its own:
 * the caller says where the data is, and every path is built from that here.
 *
 *   OPENTAXRATE_DOWNLOAD_DIR   the data directory (default: ./artifacts in the
 *                              working directory the command was started in)
 *   OPENTAXRATE_POLICY_DIR     the reviewed taxability rules, if kept elsewhere
 *   OPENTAXRATE_RESEARCH_DIR   the taxability cases and research, if kept elsewhere
 *
 * Functions that read these folders also take the folder as an argument
 * (readRuleFiles(dir), loadCases(dir), the CLI's --dir and --cases), which
 * wins over the environment.
 */
import path from "node:path";

const given = (name: string) => process.env[name] || undefined;

/** The data directory the caller works in. */
export const dataDir = () => path.resolve(given("OPENTAXRATE_DOWNLOAD_DIR") ?? "artifacts");
/** Every agency file, answer and cited page, filed by URL. */
export const evidenceRawDir = () => path.join(dataDir(), "evidence", "raw");
/** The reviewed rule files, areas.json and watch.json. */
export const rulesDir = () => path.resolve(given("OPENTAXRATE_POLICY_DIR") ?? path.join(dataDir(), "taxability", "rules"));
/** Benchmark cases, examples and research beside the rules. */
export const researchDir = () => path.resolve(given("OPENTAXRATE_RESEARCH_DIR") ?? path.join(dataDir(), "taxability", "research"));
