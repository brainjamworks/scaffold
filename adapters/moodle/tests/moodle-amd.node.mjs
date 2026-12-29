import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";

test("keeps Moodle Grunt as the sole owner of AMD deployment artifacts", async () => {
  const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(manifest.scripts["build:amd"], undefined);
  assert.equal(manifest.scripts["build:unchecked"], "vp build");
  assert.match(manifest.scripts["test:unchecked"], /tests\/moodle-amd\.node\.mjs/);

  for (const dependency of [
    "@babel/core",
    "@babel/preset-env",
    "babel-plugin-system-import-transformer",
    "babel-plugin-transform-es2015-modules-amd-lazy",
    "terser",
  ]) {
    assert.equal(manifest.devDependencies[dependency], undefined);
  }

  await assert.rejects(access(new URL("../scripts/build-amd.mjs", import.meta.url)), {
    code: "ENOENT",
  });
});

test("tracks Moodle Grunt's AMD deployment module and source map", async () => {
  const deployment = await readFile(
    new URL("../scaffold/amd/build/bootstrap.min.js", import.meta.url),
    "utf8",
  );
  const sourceMap = JSON.parse(
    await readFile(new URL("../scaffold/amd/build/bootstrap.min.js.map", import.meta.url), "utf8"),
  );

  assert.match(deployment, /\/\/# sourceMappingURL=bootstrap\.min\.js\.map\s*$/);
  assert.equal(sourceMap.version, 3);
  assert.equal(sourceMap.file, "bootstrap.min.js");
  assert.deepEqual(sourceMap.sources, ["../src/bootstrap.js"]);
  assert.deepEqual(sourceMap.sourcesContent, [
    await readFile(new URL("../scaffold/amd/src/bootstrap.js", import.meta.url), "utf8"),
  ]);
});

test("deployed AMD bootstrap mounts the latest configuration when module loads arrive out of order", async () => {
  const deployment = await readFile(
    new URL("../scaffold/amd/build/bootstrap.min.js", import.meta.url),
    "utf8",
  );
  const scripts = [];
  const mounts = [];
  const root = { isConnected: true };
  const exports = {};
  const window = {};
  const ajax = { call: (calls) => calls };
  const document = {
    getElementById: () => root,
    createElement: () => new EventTarget(),
    head: { append: (script) => scripts.push(script) },
  };
  runInNewContext(deployment, {
    window,
    document,
    define(name, dependencies, factory) {
      assert.equal(name, "mod_scaffold/bootstrap");
      assert.deepEqual(Array.from(dependencies), ["exports", "core/ajax"]);
      factory(exports, ajax);
    },
  });

  const obsolete = { bundleUrl: "/old.js" };
  const current = { bundleUrl: "/new.js" };
  exports.init("scaffold-root", obsolete);
  exports.init("scaffold-root", current);
  assert.deepEqual(
    scripts.map(({ type, src }) => ({ type, src })),
    [
      { type: "module", src: obsolete.bundleUrl },
      { type: "module", src: current.bundleUrl },
    ],
  );
  window.ScaffoldMoodle = { mountMoodle: (...args) => mounts.push(args) };
  scripts[1].dispatchEvent(new Event("load"));
  scripts[0].dispatchEvent(new Event("load"));
  await Promise.resolve();

  assert.equal(mounts.length, 1);
  const [[mountedRoot, mountedConfig, callMoodle]] = mounts;
  assert.equal(mountedRoot, root);
  assert.equal(mountedConfig, current);
  const args = { cmid: 42 };
  const request = callMoodle("mod_scaffold_get_payload", args);
  assert.equal(request.methodname, "mod_scaffold_get_payload");
  assert.equal(request.args, args);
});
