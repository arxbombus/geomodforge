import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const limit = 8000;
const pathspecs = [":(top,glob)*.md", ":(top,glob)docs/**/*.md"];

function listFiles(...options) {
  return execFileSync("git", ["ls-files", ...options, "-z", "--", ...pathspecs], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter(Boolean);
}

try {
  const selected = new Set(listFiles("--cached", "--others", "--exclude-standard"));
  for (const path of listFiles("--cached", "--ignored", "--exclude-standard"))
    selected.delete(path);
  for (const path of listFiles("--deleted")) selected.delete(path);
  for (const path of selected) {
    let count = 0;
    for (const character of readFileSync(path, "utf8")) count += character ? 1 : 0;
    if (count > limit) {
      console.error(`${path} has ${count} characters (limit ${limit}). Split this file.`);
      process.exitCode = 1;
    }
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
