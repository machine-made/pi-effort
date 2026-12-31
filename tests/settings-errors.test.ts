import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  FAST_USAGE,
  isEffortAlias,
  parseFastCommand,
  readSettingsObject,
  writeFastMode,
} from "../effort.ts";

void test("readSettingsObject throws when settings.json holds an array or number", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-effort-"));
  const settingsPath = join(dir, "settings.json");

  for (const value of [[1, 2, 3], 42]) {
    writeFileSync(settingsPath, JSON.stringify(value));
    assert.throws(
      () => readSettingsObject(settingsPath),
      /settings\.json is not a JSON object/,
    );
  }
});

void test("writeFastMode leaves the file unchanged when settings.json is not an object", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-effort-"));
  const settingsPath = join(dir, "settings.json");

  for (const value of [[1, 2, 3], 42]) {
    writeFileSync(settingsPath, JSON.stringify(value));
    const before = readFileSync(settingsPath, "utf-8");
    assert.throws(
      () => writeFastMode(settingsPath, true),
      /settings\.json is not a JSON object/,
    );
    assert.equal(readFileSync(settingsPath, "utf-8"), before);
  }
});

void test("parseFastCommand with two words throws the usage error", () => {
  assert.throws(
    () => parseFastCommand("on extra"),
    (error: Error) => {
      assert.equal(error.message, FAST_USAGE);
      return true;
    },
  );
});

void test("isEffortAlias is true for each semantic alias and false for a plain level", () => {
  for (const alias of ["min", "max"]) {
    assert.equal(isEffortAlias(alias), true);
  }
  assert.equal(isEffortAlias("low"), false);
});
