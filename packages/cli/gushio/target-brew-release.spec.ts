import { beforeEach, afterEach, describe, expect, jest, test } from "@jest/globals";
import * as path from "path";

describe("target-brew-release", () => {
  let files: Record<string, string>;
  let packedTarget: string;

  beforeEach(() => {
    files = {};
    packedTarget = "";

    const shellJs = {
      cd: jest.fn(),
      exec: jest.fn((command: string) => {
        const target = command.match(/oclif pack tarballs --targets=(\S+)/);
        if (target) {
          packedTarget = target[1];
        }
        return { code: 0, stdout: "stdout", stderr: "" };
      }),
      ls: jest.fn(() => [`leapp-v1.0.0-abcdef0-${packedTarget}.tar.xz`]),
    };
    const s3 = {
      ["S3Client"]: jest.fn(() => ({ send: jest.fn() })),
      ["PutObjectCommand"]: jest.fn(),
    };
    const modules: Record<string, any> = { shelljs: shellJs, path, os: { tmpdir: () => "/tmp" }, "@aws-sdk/client-s3": s3 };

    (global as any).gushio = { import: async (name: string) => modules[name] };
    (global as any).fs = {
      remove: jest.fn(),
      readFile: jest.fn(),
      writeFile: jest.fn((filePath: string, content: string) => {
        files[path.basename(filePath)] = content;
      }),
    };
    jest.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    delete (global as any).gushio;
    delete (global as any).fs;
    jest.restoreAllMocks();
  });

  test("run - the darwin-arm64 formula points to an arm64 tarball", async () => {
    await require("./target-brew-release").run();

    expect(packedTarget).toBe("darwin-arm64");
    expect(files["leapp-cli-darwin-arm64.rb"]).toMatch(/url ".*-darwin-arm64\.tar\.xz"/);
  });
});
