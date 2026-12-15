// Prints a value in the forms a log or a web page shows it: as it is, JSON-escaped, URL-encoded, base64, base64url and hex.
// The values are the launcher's environment names given here, plus the fixture's own secret. For the run command's tests.
const names = ["LEAK_PASS", "LEAK_ML", "PDPP_RUN_TOKEN"];
const values = [...names.map((name) => process.env[name] ?? ""), "s3cret-value-not-for-logs"].filter(Boolean);
for (const value of values) {
  const bytes = Buffer.from(value, "utf8");
  console.log(`raw: ${value}`);
  console.log(`json: ${JSON.stringify(value).slice(1, -1)}`);
  console.log(`url: ${encodeURIComponent(value)}`);
  console.log(`b64: ${bytes.toString("base64")}`);
  console.log(`b64url: ${bytes.toString("base64url")}`);
  console.log(`hex: ${bytes.toString("hex")}`);
}
if (process.argv[2] === "big") {
  // One line longer than the launcher's kept tail, with no line break in it: whatever is cut out of it takes the line with it.
  process.stdout.write(`${values[0]}${"x".repeat(200_000)}${values[0]}`);
}
