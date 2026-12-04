import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/reference-target.sh", import.meta.url));

test("reuse of a reference build requires the same vendored bytes, not just the same HEAD", () => {
  const root = mkdtempSync(join(tmpdir(), "reference-cache-"));
  const checkout = join(root, "checkout");
  try {
    const result = spawnSync(
      "bash",
      [
        "-c",
        String.raw`
source "$1"
export PDPP_DC_REF="$2"
STATE_ROOT="$3"
mkdir -p "$PDPP_DC_REF/reference-implementation/vendor/read-core" "$PDPP_DC_REF/node_modules"
cd "$PDPP_DC_REF"
git init -q
printf 'dist/\nnode_modules/\n' > .gitignore
printf 'fixture\n' > README.md
git add .gitignore README.md
git -c user.name=Fixture -c user.email=fixture@example.invalid commit -qm fixture
npm() {
  [ "$1" = run ] && [ "$2" = build ] || return 1
  mkdir -p dist
  printf 'original entry\n' > dist/index.js
  printf 'original chunk\n' > dist/chunk.js
}
build_vendored_and_stamp
is_installed || { echo "unchanged cache was refused" >&2; exit 11; }
test "$(git status --porcelain)" = ""
# A pristine HEAD and unchanged entrypoint are insufficient: a built chunk changed.
printf 'modified chunk\n' > reference-implementation/vendor/read-core/dist/chunk.js
test "$(git status --porcelain)" = ""
if is_installed; then echo "stale vendored bytes were accepted" >&2; exit 12; fi
# Rebuilding writes a new stamp only after fresh output exists.
build_vendored_and_stamp
is_installed || { echo "rebuilt cache was refused" >&2; exit 13; }
`,
        "fixture",
        script,
        checkout,
        join(root, "state"),
      ],
      { encoding: "utf8" }
    );
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
