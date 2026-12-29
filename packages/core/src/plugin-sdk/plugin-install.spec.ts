import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import * as crypto from "crypto";
import * as fsExtra from "fs-extra";
import * as os from "os";
import * as path from "path";
import * as tar from "tar";
import { PluginManagerService } from "./plugin-manager-service";
import { PluginInstallCandidate } from "./plugin-install-candidate";
import { LogLevel, LogService } from "../services/log-service";
import { ILogger } from "../interfaces/i-logger";
import { FileService } from "../services/file-service";
import { WorkspaceConsistencyService } from "../services/workspace-consistency-service";
import { Repository } from "../services/repository";
import { INativeService } from "../interfaces/i-native-service";

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number): string => new Date(Date.now() - days * DAY).toISOString();

/** Logs and toasts kept apart, so a test can tell what the user saw. */
class SplitLogger implements ILogger {
  readonly logged: { message: string; level: LogLevel }[] = [];
  readonly shown: { message: string; level: LogLevel }[] = [];
  log(message: string, level: LogLevel): void {
    this.logged.push({ message, level });
  }
  show(message: string, level: LogLevel): void {
    this.shown.push({ message, level });
  }
}

/** The npm registry boundary: answers by URL and records every request. */
class FakeHttp {
  readonly requests: string[] = [];
  readonly routes = new Map<string, () => any>();
  serve(url: string, answer: () => any): void {
    this.routes.set(url, answer);
  }
  get(url: string, _options: any): { toPromise: () => Promise<any> } {
    this.requests.push(url);
    return {
      toPromise: async () => {
        const route = this.routes.get(url);
        if (!route) throw new Error(`HTTP 404 ${url}`);
        return route();
      },
    };
  }
}

/** A real npm-style tarball (files under package/) and its sha512 integrity. */
const buildTarball = async (files: Record<string, string>): Promise<{ bytes: Buffer; integrity: string }> => {
  const workDir = fsExtra.mkdtempSync(path.join(os.tmpdir(), "plugin-tarball-"));
  for (const [name, content] of Object.entries(files)) {
    fsExtra.outputFileSync(path.join(workDir, "package", name), content);
  }
  const tarFile = path.join(workDir, "plugin.tgz");
  await tar.c({ gzip: true, file: tarFile, cwd: workDir }, ["package"]);
  const bytes = fsExtra.readFileSync(tarFile);
  fsExtra.removeSync(workDir);
  return { bytes, integrity: "sha512-" + crypto.createHash("sha512").update(bytes).digest("base64") };
};

const PLUGIN_JS = 'class HelloPlugin { constructor() { this.pluginType = "AwsCredentialsPlugin"; } }\nmodule.exports = { HelloPlugin };\n';
const pluginPackageJson = (version = "1.2.0"): string =>
  JSON.stringify({
    name: "leapp-hello",
    version,
    author: "alice",
    description: "Says hello",
    keywords: ["leapp-plugin"],
    leappPlugin: { supportedOS: ["mac", "windows", "linux"], supportedSessions: ["aws"] },
  });

/** Every file under a folder with its bytes, to prove a folder was not touched. */
const snapshot = (dir: string): Record<string, string> => {
  const out: Record<string, string> = {};
  if (!fsExtra.existsSync(dir)) return out;
  const walk = (current: string): void => {
    for (const entry of fsExtra.readdirSync(current)) {
      const full = path.join(current, entry);
      if (fsExtra.lstatSync(full).isDirectory()) walk(full);
      else out[path.relative(dir, full)] = fsExtra.readFileSync(full).toString("base64");
    }
  };
  walk(dir);
  return out;
};

describe("plugin install: confirmation, name validation, integrity", () => {
  let homeDir: string;
  let leappDir: string;
  let pluginsDir: string;
  let http: FakeHttp;
  let logger: SplitLogger;
  let service: PluginManagerService;
  let savedFlavor: string | undefined;
  let tarball: { bytes: Buffer; integrity: string };

  const registryDocument = (overrides: { version?: any; root?: any } = {}): any => ({
    name: "leapp-hello",
    keywords: ["leapp-plugin"],
    "dist-tags": { latest: "1.2.0" },
    time: { created: daysAgo(400), "1.0.0": daysAgo(400), "1.1.0": daysAgo(200), "1.2.0": daysAgo(20) },
    maintainers: [{ name: "alice" }, { name: "bob" }],
    versions: {
      "1.0.0": {},
      "1.1.0": {},
      "1.2.0": {
        description: "Says hello",
        _npmUser: { name: "alice" },
        repository: { type: "git", url: "git+https://github.com/alice/leapp-hello.git" },
        dist: { tarball: "https://registry.npmjs.org/leapp-hello/-/leapp-hello-1.2.0.tgz", integrity: tarball.integrity },
        ...(overrides.version ?? {}),
      },
    },
    ...(overrides.root ?? {}),
  });

  const serveRegistry = (document: any, downloads: () => any = () => ({ downloads: 250, package: "leapp-hello" })): void => {
    http.serve("https://registry.npmjs.org/leapp-hello", () => document);
    http.serve("https://api.npmjs.org/downloads/point/last-week/leapp-hello", downloads);
    http.serve(document.versions["1.2.0"].dist.tarball, () =>
      tarball.bytes.buffer.slice(tarball.bytes.byteOffset, tarball.bytes.byteOffset + tarball.bytes.length)
    );
  };

  const candidate = (overrides: Partial<PluginInstallCandidate> = {}): PluginInstallCandidate => ({
    packageName: "leapp-hello",
    version: "1.2.0",
    description: "Says hello",
    publisher: "alice",
    officialPublisher: false,
    publishedAt: daysAgo(20),
    firstPublishedAt: daysAgo(400),
    versionCount: 3,
    maintainerCount: 2,
    repositoryUrl: "https://github.com/alice/leapp-hello.git",
    weeklyDownloads: 250,
    lowAdoption: false,
    npmUrl: "https://www.npmjs.com/package/leapp-hello",
    tarballUrl: "https://registry.npmjs.org/leapp-hello/-/leapp-hello-1.2.0.tgz",
    integrity: tarball.integrity,
    warnings: [],
    installedVersion: undefined,
    ...overrides,
  });

  beforeEach(async () => {
    savedFlavor = process.env.LEAPP_FLAVOR;
    delete process.env.LEAPP_FLAVOR;
    homeDir = fsExtra.mkdtempSync(path.join(os.tmpdir(), "plugin-install-"));
    leappDir = path.join(homeDir, ".Leapp");
    pluginsDir = path.join(leappDir, "plugins");
    tarball = await buildTarball({ "package.json": pluginPackageJson(), "plugin.js": PLUGIN_JS });

    const testOs = Object.create(os);
    testOs.homedir = () => homeDir;
    const nativeService = {
      fs: fsExtra,
      os: testOs,
      path,
      tar,
      crypto,
      process,
      machineId: "plugin-install-test-machine-id",
      requireModule: (modulePath: string) => {
        delete require.cache[require.resolve(modulePath)];
        return require(modulePath);
      },
      // folder-hash: only the shape loadFromPluginDir reads (signature validation is off)
      hashElement: { hashElement: async () => ({ hash: "unused", children: [{}] }) },
    } as unknown as INativeService;

    logger = new SplitLogger();
    const logService = new LogService(logger);
    const fileService = new FileService(nativeService);
    const repository = new Repository(nativeService, fileService, new WorkspaceConsistencyService(fileService, nativeService, logService));
    http = new FakeHttp();
    service = new PluginManagerService(undefined, nativeService, logService, repository, { getCompatibleTypes: () => ["awsIamUser"] } as any, http);
    service.verifyAndGeneratePluginFolderIfMissing();
  });

  afterEach(() => {
    if (savedFlavor === undefined) delete process.env.LEAPP_FLAVOR;
    else process.env.LEAPP_FLAVOR = savedFlavor;
    fsExtra.removeSync(homeDir);
  });

  describe("parsePluginLink", () => {
    test.each(["leapp://leapp-helloworld", "leapp://leapp-helloworld/", "leapp-helloworld"])("%s gives leapp-helloworld", (input) => {
      expect(service.parsePluginLink(input)).toBe("leapp-helloworld");
    });

    test("a qa-flavor link gives the package name", () => {
      process.env.LEAPP_FLAVOR = "qa";
      expect(service.parsePluginLink("leapp-qa://leapp-helloworld")).toBe("leapp-helloworld");
    });

    test("a scoped link gives the scoped name", () => {
      expect(service.parsePluginLink("leapp://@scope/name")).toBe("@scope/name");
    });

    test.each([
      ["leapp://@x/../../leapp-helloworld", "@x/../../leapp-helloworld is not a valid npm package name"],
      ["leapp://../evil", "../evil is not a valid npm package name"],
      ["leapp://Bad Name", "Bad Name is not a valid npm package name"],
      ["leapp://", " is not a valid npm package name"],
    ])("%s is refused", (input, message) => {
      expect(() => service.parsePluginLink(input)).toThrow(message);
    });

    test("a 215-character name is refused", () => {
      const name = "a".repeat(215);
      expect(() => service.parsePluginLink(`leapp://${name}`)).toThrow(`${name} is not a valid npm package name`);
    });
  });

  describe("inspectPlugin reads, writes nothing", () => {
    test("returns what the registry says and requests only metadata and downloads", async () => {
      const document = registryDocument();
      serveRegistry(document);
      const before = snapshot(leappDir);

      const result = await service.inspectPlugin("leapp://leapp-hello");

      expect(result).toEqual(candidate({ publishedAt: document.time["1.2.0"], firstPublishedAt: document.time.created }));
      expect(http.requests).toEqual(["https://registry.npmjs.org/leapp-hello", "https://api.npmjs.org/downloads/point/last-week/leapp-hello"]);
      expect(snapshot(leappDir)).toEqual(before);
    });

    test("a scoped name is requested with %2F", async () => {
      await service.inspectPlugin("leapp://@scope/name").catch(() => undefined);
      expect(http.requests[0]).toBe("https://registry.npmjs.org/@scope%2Fname");
    });

    test("reports the installed version", async () => {
      serveRegistry(registryDocument());
      fsExtra.outputFileSync(path.join(pluginsDir, "leapp-hello", "package.json"), pluginPackageJson("1.0.0"));
      expect((await service.inspectPlugin("leapp-hello")).installedVersion).toBe("1.0.0");
    });

    test("a publisher of the official Leapp packages is marked official", async () => {
      serveRegistry(registryDocument({ version: { _npmUser: { name: "urz9999" } } }));
      const result = await service.inspectPlugin("leapp-hello");
      expect(result.publisher).toBe("urz9999");
      expect(result.officialPublisher).toBe(true);
    });

    test("a package first published 10 days ago is low adoption", async () => {
      serveRegistry(registryDocument({ root: { time: { created: daysAgo(10), "1.2.0": daysAgo(10) } } }));
      expect((await service.inspectPlugin("leapp-hello")).lowAdoption).toBe(true);
    });

    test("a package with 40 weekly downloads is low adoption", async () => {
      serveRegistry(registryDocument(), () => ({ downloads: 40, package: "leapp-hello" }));
      expect((await service.inspectPlugin("leapp-hello")).lowAdoption).toBe(true);
    });
  });

  describe("what the registry does not vouch for", () => {
    test("a package without the leapp-plugin keyword is refused before any download", async () => {
      serveRegistry(registryDocument({ root: { keywords: ["other"] } }));
      await expect(service.inspectPlugin("leapp-hello")).rejects.toThrow("leapp-hello is not a Leapp plugin");
      expect(http.requests.some((url) => url.endsWith(".tgz"))).toBe(false);
    });

    test("a tarball outside the npm registry is a warning, not a refusal", async () => {
      serveRegistry(registryDocument({ version: { dist: { tarball: "https://evil.example/leapp-hello-1.2.0.tgz", integrity: tarball.integrity } } }));
      const result = await service.inspectPlugin("leapp-hello");
      expect(result.warnings).toEqual(["The package is downloaded from outside the npm registry (evil.example)."]);
      expect(http.requests.some((url) => url.endsWith(".tgz"))).toBe(false);
    });

    test("a version without an sha512 checksum is a warning, and integrity is undefined", async () => {
      serveRegistry(
        registryDocument({ version: { dist: { tarball: "https://registry.npmjs.org/leapp-hello/-/leapp-hello-1.2.0.tgz", shasum: "abc" } } })
      );
      const result = await service.inspectPlugin("leapp-hello");
      expect(result.warnings).toEqual(["The npm registry publishes no sha512 checksum for this version, so the download cannot be verified."]);
      expect(result.integrity).toBeUndefined();
    });

    test.each([
      ["HTTP 500", (): any => Promise.reject(new Error("HTTP 500"))],
      [
        "a network error",
        (): any => {
          throw new Error("ECONNRESET");
        },
      ],
      ["an answer without a number", (): any => ({ error: "package not found" })],
    ])("with %s from the downloads API, weeklyDownloads is undefined and inspect still resolves", async (_case, downloads) => {
      serveRegistry(registryDocument(), downloads);
      const result = await service.inspectPlugin("leapp-hello");
      expect(result.weeklyDownloads).toBeUndefined();
      expect(result.packageName).toBe("leapp-hello");
    });
  });

  describe("the download must match the registry checksum", () => {
    test("a mismatch is refused and nothing in plugins changes", async () => {
      serveRegistry(registryDocument());
      fsExtra.outputFileSync(path.join(pluginsDir, "leapp-hello", "package.json"), pluginPackageJson("1.0.0"));
      fsExtra.outputFileSync(path.join(pluginsDir, "leapp-hello", "plugin.js"), "// old version");
      const before = snapshot(pluginsDir);
      const other = await buildTarball({ "package.json": pluginPackageJson("6.6.6"), "plugin.js": "// not the same" });

      await expect(service.installPlugin(candidate({ integrity: other.integrity }))).rejects.toThrow(
        "leapp-hello@1.2.0: the downloaded package does not match the registry checksum. Nothing was installed."
      );
      expect(snapshot(pluginsDir)).toEqual(before);
    });

    test("matching bytes install the tarball's files", async () => {
      serveRegistry(registryDocument());
      await service.installPlugin(candidate());
      expect(fsExtra.readFileSync(path.join(pluginsDir, "leapp-hello", "package.json"), "utf-8")).toBe(pluginPackageJson());
      expect(fsExtra.readFileSync(path.join(pluginsDir, "leapp-hello", "plugin.js"), "utf-8")).toBe(PLUGIN_JS);
    });

    test("with no integrity the tarball is installed without a comparison", async () => {
      serveRegistry(registryDocument());
      await service.installPlugin(candidate({ integrity: undefined }));
      expect(fsExtra.readFileSync(path.join(pluginsDir, "leapp-hello", "plugin.js"), "utf-8")).toBe(PLUGIN_JS);
    });
  });

  describe("requestInstall", () => {
    test("a refused link installs nothing and is not asked again in this run; Options asks again", async () => {
      serveRegistry(registryDocument());
      const seen: PluginInstallCandidate[] = [];
      const refuse = async (c: PluginInstallCandidate): Promise<boolean> => {
        seen.push(c);
        return false;
      };
      const before = snapshot(pluginsDir);

      expect(await service.requestInstall("leapp://leapp-hello", "link", refuse)).toBe(false);
      expect(seen.map((c) => c.packageName)).toEqual(["leapp-hello"]);
      expect(http.requests.some((url) => url.endsWith(".tgz"))).toBe(false);
      expect(snapshot(pluginsDir)).toEqual(before);
      expect(logger.logged.map((e) => e.message)).toContain("Plugin leapp-hello not installed: refused by the user");

      const requestsBefore = http.requests.length;
      expect(await service.requestInstall("leapp://leapp-hello", "link", refuse)).toBe(false);
      expect(seen.length).toBe(1);
      expect(http.requests.length).toBe(requestsBefore);
      expect(logger.logged.map((e) => e.message)).toContain("Plugin install request for leapp-hello ignored: refused earlier in this session");

      expect(await service.requestInstall("leapp-hello", "options", refuse)).toBe(false);
      expect(seen.length).toBe(2);
      expect(logger.shown).toEqual([]);
    });

    test("an accepted install is loaded when requestInstall resolves", async () => {
      serveRegistry(registryDocument());
      expect(await service.requestInstall("leapp://leapp-hello", "link", async () => true)).toBe(true);
      expect(service.pluginContainers.map((c) => c.metadata.uniqueName)).toEqual(["leapp-hello"]);
    });

    test("a second request while one waits for an answer is ignored; afterwards requests work again", async () => {
      serveRegistry(registryDocument());
      let answer: (value: boolean) => void;
      const pending = new Promise<boolean>((resolve) => (answer = resolve));
      const first = service.requestInstall("leapp://leapp-hello", "link", () => pending);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const requestsBefore = http.requests.length;
      let secondConfirmCalled = false;

      expect(
        await service.requestInstall("leapp://other-plugin", "options", async () => {
          secondConfirmCalled = true;
          return true;
        })
      ).toBe(false);
      expect(secondConfirmCalled).toBe(false);
      expect(http.requests.length).toBe(requestsBefore);
      expect(logger.logged.map((e) => e.message)).toContain(
        "Plugin install request for other-plugin ignored: another request is waiting for an answer"
      );

      answer(false);
      expect(await first).toBe(false);
      let thirdConfirmCalled = false;
      await service.requestInstall("leapp-hello", "options", async () => {
        thirdConfirmCalled = true;
        return false;
      });
      expect(thirdConfirmCalled).toBe(true);
    });

    test("a request whose inspect fails leaves no pending state", async () => {
      serveRegistry(registryDocument({ root: { keywords: [] } }));
      await expect(service.requestInstall("leapp-hello", "options", async () => true)).rejects.toThrow("leapp-hello is not a Leapp plugin");
      serveRegistry(registryDocument());
      let confirmCalled = false;
      await service.requestInstall("leapp-hello", "options", async () => {
        confirmCalled = true;
        return false;
      });
      expect(confirmCalled).toBe(true);
    });
  });
});
