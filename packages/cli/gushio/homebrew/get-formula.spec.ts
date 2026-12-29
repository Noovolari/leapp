import { describe, expect, test } from "@jest/globals";

describe("get-formula", () => {
  const formula: string = require("./get-formula")("1.0.0", "https://registry.example/leapp-cli-1.0.0.tgz", "abc123");

  test("version, url and sha256 are written in the formula", () => {
    expect(formula).toContain('version "1.0.0"');
    expect(formula).toContain('url "https://registry.example/leapp-cli-1.0.0.tgz"');
    expect(formula).toContain('sha256 "abc123"');
  });

  test("keytar's native addon is built after the npm install, which ignores the install scripts", () => {
    const install = formula.indexOf('system "npm", "install", *std_npm_args');
    const keytar = formula.indexOf('cd libexec/"lib/node_modules/@noovolari/leapp-cli/node_modules/keytar" do');
    const build = formula.indexOf('system "npm", "run", "build"');

    expect(install).toBeGreaterThan(-1);
    expect(keytar).toBeGreaterThan(install);
    expect(build).toBeGreaterThan(keytar);
  });
});
