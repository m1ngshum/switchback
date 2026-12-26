import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";

test("extension ZIP contains the candidate and its runtime assets", () => {
  const output = mkdtempSync(join(tmpdir(), "switchback-package-"));
  try {
    execFileSync("sh", ["scripts/package-extension.sh", output]);
    const zip = join(output, "switchback.zip");
    execFileSync("unzip", ["-tq", zip]);
    execFileSync("shasum", ["-a", "256", "-c", "switchback.zip.sha256"], {cwd: output});

    const entries = execFileSync("unzip", ["-Z1", zip], {encoding: "utf8"}).trim().split("\n");
    const readEntry = (name) => execFileSync("unzip", ["-p", zip, name]);
    const manifest = JSON.parse(readEntry("manifest.json"));
    assert.equal(manifest.name, "Switchback");
    assert.equal(manifest.version, "0.3.0");
    assert.deepEqual(manifest.icons, {
      16: "icon-16.png", 32: "icon-32.png", 48: "icon-48.png", 128: "icon-128.png",
    });
    assert.deepEqual(manifest.action.default_icon, {16: "icon-16.png", 32: "icon-32.png"});

    const pages = [manifest.options_ui.page, "preview.html"];
    const logos = ["logo-light.svg", "logo-dark.svg"];
    const scripts = ["background.js", "clean-link.js", "image-validation.js", "preview.js", "selected-tabs.js", "setup.js"];
    const expected = ["manifest.json", ...pages, ...scripts, ...Object.values(manifest.icons), ...logos];
    assert.deepEqual(entries.sort(), expected.sort());
    assert.equal(manifest.background.service_worker, "background.js");
    for (const [size, icon] of Object.entries(manifest.icons)) {
      const png = readEntry(icon);
      assert.deepEqual(png, readFileSync(join("branding", icon)));
      assert.equal(png.readUInt32BE(16), Number(size));
      assert.equal(png.readUInt32BE(20), Number(size));
    }
    for (const logo of logos) {
      assert.match(readEntry(logo).toString(), /<title>Switchback<\/title>/);
      assert.deepEqual(readEntry(logo), readFileSync(join("branding", logo)));
    }
    for (const page of pages) {
      const html = readEntry(page).toString();
      assert.ok(html.includes('alt="Switchback"'));
      assert.ok(html.includes('media="(prefers-color-scheme: dark)" srcset="logo-dark.svg"'));
      assert.ok(html.includes('src="logo-light.svg"'));
      assert.ok(html.includes(`src="${page.replace(".html", ".js")}"`));
    }
    for (const script of scripts) {
      const js = readEntry(script);
      assert.deepEqual(js, readFileSync(join("dist", script)));
      for (const [, imported] of js.toString().matchAll(/from ["']\.\/([^"']+)["']/g)) {
        assert.ok(entries.includes(imported), `${script} imports missing ${imported}`);
      }
    }
  } finally {
    rmSync(output, {force: true, recursive: true});
  }
});
