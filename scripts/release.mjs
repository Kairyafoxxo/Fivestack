// Usage: npm run release -- 0.2.0
// Bumps the version everywhere, commits, tags and pushes. GitHub Actions then
// builds the installer and every installed copy updates itself.
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const v = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(v ?? "")) {
  console.error("Usage: npm run release -- <major.minor.patch>");
  process.exit(1);
}
const json = (p, f) => {
  const d = JSON.parse(readFileSync(p, "utf8"));
  f(d);
  writeFileSync(p, JSON.stringify(d, null, 2) + "\n");
};
json("package.json", (d) => (d.version = v));
json("src-tauri/tauri.conf.json", (d) => (d.version = v));
const cargo = readFileSync("src-tauri/Cargo.toml", "utf8").replace(/^version = ".*"$/m, `version = "${v}"`);
writeFileSync("src-tauri/Cargo.toml", cargo);

const run = (c) => execSync(c, { stdio: "inherit" });
run("npm install --package-lock-only --ignore-scripts");
run("git add package.json package-lock.json src-tauri/tauri.conf.json src-tauri/Cargo.toml");
run(`git commit -m "Release v${v}"`);
run(`git tag -a v${v} -m "v${v}"`);
run("git push --follow-tags");
console.log(`Tagged v${v}. Watch the build under the Actions tab.`);
