import { PluginManagerService } from "@noovolari/leapp-core/plugin-sdk/plugin-manager-service";
import { LogLevel, LogService } from "@noovolari/leapp-core/services/log-service";
import { constants } from "@noovolari/leapp-core/models/constants";

export const HOME = "/home/qa";
export const PLUGINS_DIR = `${HOME}/${constants.leappDir}/plugins`;
export const DEEPLINK_FILE = `${HOME}/${constants.deeplinkFile}`;
export const TARBALL_URL = "https://registry.npmjs.org/leapp-hello/-/leapp-hello-1.2.0.tgz";
const DAY = 24 * 60 * 60 * 1000;
export const daysAgo = (days: number): string => new Date(Date.now() - days * DAY).toISOString();

const join = (...parts: string[]): string => parts.join("/").replace(/\/+/g, "/");
const parent = (file: string): string => file.substring(0, file.lastIndexOf("/")) || "/";

/** The filesystem boundary, in memory (Karma runs in Chrome, without Node's fs). Folders are implied by their files, or kept in `dirs`. */
export class MemoryFs {
  readonly files = new Map<string, string>();
  readonly dirs = new Set<string>();
  existsSync = (p: string): boolean => this.files.has(p) || this.isDir(p);
  mkdirSync = (p: string): void => void this.dirs.add(p);
  ensureDir = async (p: string): Promise<void> => void this.dirs.add(p);
  writeFileSync = (p: string, data: any): void => {
    this.files.set(p, typeof data === "string" ? data : new TextDecoder().decode(data));
    this.dirs.add(parent(p));
  };
  readFileSync = (p: string): string => {
    if (!this.files.has(p)) throw new Error(`ENOENT: ${p}`);
    return this.files.get(p);
  };
  removeSync = (p: string): void => {
    for (const key of [...this.files.keys()]) if (key === p || key.startsWith(p + "/")) this.files.delete(key);
    for (const key of [...this.dirs]) if (key === p || key.startsWith(p + "/")) this.dirs.delete(key);
  };
  remove = async (p: string): Promise<void> => this.removeSync(p);
  lstatSync = (p: string): { isDirectory: () => boolean } => ({ isDirectory: () => this.isDir(p) });
  readdirSync = (p: string): string[] => {
    const names = new Set<string>();
    for (const key of [...this.files.keys(), ...this.dirs]) {
      if (key.startsWith(p + "/")) names.add(key.substring(p.length + 1).split("/")[0]);
    }
    return [...names];
  };
  /** Every file under a folder, to prove a folder was not touched. */
  snapshot(dir: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [key, value] of this.files) if (key.startsWith(dir + "/")) out[key] = value;
    return out;
  }
  private isDir(p: string): boolean {
    return this.dirs.has(p) || [...this.files.keys()].some((key) => key.startsWith(p + "/"));
  }
}

/** The npm registry boundary: answers by URL and records every request. */
export class FakeRegistry {
  readonly requests: string[] = [];
  private readonly routes = new Map<string, () => any>();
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
  tarballRequested(): boolean {
    return this.requests.some((url) => url.endsWith(".tgz"));
  }
}

export const pluginPackageJson = (version = "1.2.0"): string =>
  JSON.stringify({
    name: "leapp-hello",
    version,
    author: "alice",
    description: "Says hello",
    keywords: ["leapp-plugin"],
    leappPlugin: { supportedOS: ["mac", "windows", "linux"], supportedSessions: ["aws"] },
  });

/**
 * The registry document of leapp-hello. The test tarball is a JSON file map (the fake tar expands it), and its version
 * publishes no sha512 by default: a browser has no synchronous sha512, and the checksum is covered by the core tests.
 */
export const registryDocument = (overrides: { version?: any; root?: any } = {}): any => ({
  name: "leapp-hello",
  keywords: ["leapp-plugin"],
  "dist-tags": { latest: "1.2.0" },
  time: {
    created: "2025-11-16T10:00:00.000Z",
    "1.0.0": "2025-11-16T10:00:00.000Z",
    "1.1.0": "2026-06-04T10:00:00.000Z",
    "1.2.0": "2026-12-01T10:00:00.000Z",
  },
  maintainers: [{ name: "alice" }, { name: "bob" }],
  versions: {
    "1.0.0": {},
    "1.1.0": {},
    "1.2.0": {
      description: "Says hello",
      _npmUser: { name: "alice" },
      repository: { type: "git", url: "git+https://github.com/alice/leapp-hello.git" },
      dist: { tarball: TARBALL_URL },
      ...(overrides.version ?? {}),
    },
  },
  ...(overrides.root ?? {}),
});

export const PLUGIN_FILES = { "package.json": pluginPackageJson(), "plugin.js": "module.exports = { HelloPlugin }" };

export const serveRegistry = (registry: FakeRegistry, document: any, weeklyDownloads = 250): void => {
  registry.serve("https://registry.npmjs.org/leapp-hello", () => document);
  registry.serve("https://api.npmjs.org/downloads/point/last-week/leapp-hello", () => ({ downloads: weeklyDownloads, package: "leapp-hello" }));
  registry.serve(document.versions["1.2.0"].dist.tarball, () => new TextEncoder().encode(JSON.stringify(PLUGIN_FILES)).buffer);
};

/** Logs and toasts kept apart, so a test can tell what the user saw. */
export class SplitLogger {
  readonly logged: { message: string; level: LogLevel }[] = [];
  readonly shown: { message: string; level: LogLevel }[] = [];
  log(message: string, level: LogLevel): void {
    this.logged.push({ message, level });
  }
  show(message: string, level: LogLevel): void {
    this.shown.push({ message, level });
  }
}

class HelloPlugin {
  pluginType = "AwsCredentialsPlugin";
}

export interface PluginWorld {
  fs: MemoryFs;
  registry: FakeRegistry;
  logger: SplitLogger;
  logService: LogService;
  pluginManagerService: PluginManagerService;
  nativeService: any;
}

/** Node's Buffer, which the Electron renderer has and Karma's Chrome lacks: only what the install path uses. */
if (!(globalThis as any).Buffer) {
  (globalThis as any).Buffer = { from: (data: ArrayBuffer | Uint8Array) => new Uint8Array(data as ArrayBuffer) };
}

/** The real core PluginManagerService over in-memory boundaries (filesystem, tar, registry). */
export const pluginWorld = (): PluginWorld => {
  const fs = new MemoryFs();
  const registry = new FakeRegistry();
  const logger = new SplitLogger();
  const logService = new LogService(logger as any);
  const nativeService = {
    fs,
    os: { homedir: () => HOME },
    path: { join },
    tar: {
      x: async (options: { file: string; strip: number; ["C"]: string }) => {
        const entries = JSON.parse(fs.readFileSync(options.file));
        for (const [name, content] of Object.entries(entries)) fs.writeFileSync(join(options["C"], name), content as string);
      },
    },
    crypto: {},
    requireModule: () => ({ ["HelloPlugin"]: HelloPlugin }),
    hashElement: { hashElement: async () => ({ hash: "unused", children: [{}] }) },
  };
  const statuses = new Map<string, any>();
  const repository = {
    getPluginStatus: (name: string) => statuses.get(name),
    createPluginStatus: (name: string) => statuses.set(name, { pluginName: name, active: true }),
  };
  const pluginManagerService = new PluginManagerService(
    undefined,
    nativeService as any,
    logService,
    repository as any,
    { getCompatibleTypes: () => ["awsIamUser"] } as any,
    registry
  );
  pluginManagerService.verifyAndGeneratePluginFolderIfMissing();
  return { fs, registry, logger, logService, pluginManagerService, nativeService };
};

/** Waits until the plugin confirmation dialog is in the page (the registry answers asynchronously). */
export const waitForDialog = async (): Promise<HTMLElement> => {
  for (let i = 0; i < 100; i++) {
    const dialog = document.querySelector("app-confirmation-dialog") as HTMLElement;
    if (dialog) return dialog;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("the confirmation dialog was not shown");
};

export const dialogButton = (dialog: HTMLElement, label: string): HTMLElement =>
  [...dialog.querySelectorAll("button, a")].find((element) => element.textContent.trim() === label) as HTMLElement;
