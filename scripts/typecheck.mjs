import { readFileSync } from "node:fs";
import { relative } from "node:path";
import ts from "typescript";

const config = ts.readConfigFile("tsconfig.json", ts.sys.readFile);
if (config.error) throw new Error(config.error.messageText);
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd());
const program = ts.createProgram(parsed.fileNames, parsed.options);
const diagnostics = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)];

// Baseline from 3c23b4d. Match the actual expression, not shifting line numbers.
const debt = JSON.parse(readFileSync("scripts/type-debt.json", "utf8"));
const added = [];
for (const issue of diagnostics) {
  const { file, code, start, length, messageText } = issue;
  if (!file) {
    added.push(issue);
    continue;
  }
  const name = relative(process.cwd(), file.fileName).replaceAll("\\", "/");
  const span = file.text.slice(start, start + length).replace(/\s+/g, " ");
  const key = [name, code, span, ts.flattenDiagnosticMessageText(messageText, " ")].join(" | ");
  if (debt[key] > 0) debt[key]--;
  else added.push(issue);
}

const stale = Object.entries(debt).filter(([, count]) => count > 0);
console.log(`类型检查 ${parsed.fileNames.length} 个文件，存量 ${diagnostics.length - added.length}，新增 ${added.length}`);
if (added.length) {
  console.error(ts.formatDiagnostics(added, {
    getCanonicalFileName: (name) => name,
    getCurrentDirectory: process.cwd,
    getNewLine: () => "\n",
  }));
  process.exitCode = 1;
}
if (stale.length) {
  console.error("请从 scripts/type-debt.json 扣除已修复项，禁止增加存量", stale);
  process.exitCode = 1;
}
