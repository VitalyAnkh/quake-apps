/* eslint jsdoc/require-jsdoc: off */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

const extensionSlug = "quake-apps";
const extensionDomain = "vitalyankh.github.io";
const extensionUuid = `${extensionSlug}@${extensionDomain}`;
const schemaId = `org.gnome.shell.extensions.${extensionSlug}`;
const schemaPath = `/org/gnome/shell/extensions/${extensionSlug}/`;
const repo = "VitalyAnkh/quake-apps";

const legacySlug = ["quake", "terminal"].join("-");
const legacyTitle = ["Quake", "Terminal"].join(" ");
const legacyPot = ["Quake", "Terminal"].join("-");
const legacyOwner = ["diego", "dario88"].join("");
const legacyDomain = [legacyOwner, "github", "io"].join(".");
const legacyUuid = `${legacySlug}@${legacyDomain}`;
const legacySchemaId = `org.gnome.shell.extensions.${legacySlug}`;
const legacySchemaPath = `/org/gnome/shell/extensions/${legacySlug}/`;
const legacyRepo = `${legacyOwner}/${legacySlug}`;
const historicalLegacyReferenceFiles = new Set(["CHANGELOG.md"]);

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function trackedFiles() {
  return execFileSync("git", ["ls-files"], { encoding: "utf8" })
    .trim()
    .split("\n")
    .filter(Boolean);
}

function isTextFile(path) {
  const bytes = readFileSync(path);
  return !bytes.includes(0);
}

describe("extension identity", () => {
  it("uses the Quake Apps metadata, package, and schema identity", () => {
    const metadata = readJson("src/metadata.json");
    const packageJson = readJson("package.json");
    const packageLock = readJson("package-lock.json");
    const makefile = readFileSync("Makefile", "utf8");
    const schema = readFileSync(
      "src/schemas/org.gnome.shell.extensions.quake-apps.gschema.xml",
      "utf8"
    );

    assert.equal(metadata.uuid, extensionUuid);
    assert.equal(metadata.name, "Quake Apps");
    assert.equal(metadata["settings-schema"], schemaId);
    assert.equal(metadata.url, `https://github.com/${repo}`);
    assert.equal(Number.isInteger(metadata.version), true);
    assert.equal(metadata.version > 0, true);
    assert.equal(metadata["version-name"], packageJson.version);

    assert.equal(packageJson.name, extensionSlug);
    assert.match(packageJson.version, /^\d+\.\d+\.\d+$/);
    assert.equal(packageJson.repository.url, `git+https://github.com/${repo}`);
    assert.equal(packageJson.bugs.url, `https://github.com/${repo}/issues`);
    assert.equal(packageJson.homepage, `https://github.com/${repo}#readme`);

    assert.equal(packageLock.name, extensionSlug);
    assert.equal(packageLock.version, packageJson.version);
    assert.equal(packageLock.packages[""].name, extensionSlug);
    assert.equal(packageLock.packages[""].version, packageJson.version);
    assert.match(makefile, new RegExp(`^NAME=${extensionSlug}$`, "m"));
    assert.match(makefile, new RegExp(`^DOMAIN=${extensionDomain}$`, "m"));
    assert.match(
      schema,
      new RegExp(`<schema id="${schemaId}" path="${schemaPath}">`)
    );
  });

  it("does not keep active tracked references to the old extension identity", () => {
    const legacyTokens = [
      legacySlug,
      legacyTitle,
      legacyPot,
      legacyUuid,
      legacySchemaId,
      legacySchemaPath,
      legacyRepo,
    ];
    const offenders = [];

    for (const path of trackedFiles()) {
      if (historicalLegacyReferenceFiles.has(path)) continue;
      if (!isTextFile(path)) continue;

      const haystack = `${path}\n${readFileSync(path, "utf8")}`;
      for (const token of legacyTokens) {
        if (haystack.includes(token)) {
          offenders.push(`${path}: ${token}`);
        }
      }
    }

    assert.deepEqual(offenders, []);
  });

  it("drops legacy single-app settings from the new schema", () => {
    const schemaPathOnDisk =
      "src/schemas/org.gnome.shell.extensions.quake-apps.gschema.xml";
    const schema = readFileSync(schemaPathOnDisk, "utf8");

    assert.equal(
      existsSync(
        `src/schemas/org.gnome.shell.extensions.${legacySlug}.gschema.xml`
      ),
      false
    );
    assert.doesNotMatch(schema, /terminal-id/);
    assert.doesNotMatch(schema, /terminal-shortcut/);
    assert.match(schema, /<key name="profiles" type="s">/);
    assert.match(schema, /<key name="quake-apps-profile-shortcut-0" type="as">/);
    assert.match(schema, /<key name="quake-apps-profile-shortcut-19" type="as">/);
  });
});
