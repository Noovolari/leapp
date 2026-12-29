import { Component } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BsModalService, ModalModule } from "ngx-bootstrap/modal";
import { constants } from "@noovolari/leapp-core/models/constants";
import { LogLevel } from "@noovolari/leapp-core/services/log-service";
import { ConfirmationDialogComponent } from "../components/dialogs/confirmation-dialog/confirmation-dialog.component";
import { PluginInstallService } from "./plugin-install.service";
import { WindowService } from "./window.service";
import { AppComponent } from "../app.component";
import {
  daysAgo,
  DEEPLINK_FILE,
  dialogButton,
  PLUGINS_DIR,
  pluginPackageJson,
  pluginWorld,
  PluginWorld,
  registryDocument,
  serveRegistry,
  waitForDialog,
} from "../testing/plugin-install-test-kit";
import { configure, nativeOf, openTab, settle } from "../testing/dialog-test-kit";
import { OptionsDialogComponent } from "../components/dialogs/options-dialog/options-dialog.component";

@Component({ selector: "app-other-dialog", template: "<p>Options</p>", standalone: false })
class OtherDialogComponent {}

const PERMISSIONS_WARNING =
  "A plugin runs with your permissions and can read your cloud credentials and the files on this computer. Install it only if you trust its author.";

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 5));
};

describe("desktop plugin install confirmation", () => {
  let world: PluginWorld;
  let modalService: BsModalService;
  let windowService: WindowService;
  let service: PluginInstallService;
  let unhandled: any[];
  const onUnhandled = (event: PromiseRejectionEvent): void => {
    unhandled.push(event.reason);
    event.preventDefault();
  };

  beforeEach(async () => {
    unhandled = [];
    window.addEventListener("unhandledrejection", onUnhandled);
    world = pluginWorld();
    await TestBed.configureTestingModule({
      imports: [ModalModule],
      declarations: [ConfirmationDialogComponent, OtherDialogComponent],
    }).compileComponents();
    modalService = TestBed.inject(BsModalService);
    const appProvider = { logService: world.logService, pluginManagerService: world.pluginManagerService } as any;
    windowService = new WindowService(modalService, { currentWindow: { show: () => {} } } as any, appProvider);
    service = new PluginInstallService(appProvider, windowService);
  });

  afterEach(async () => {
    for (let i = modalService.getModalsCount(); i >= 1; i--) modalService.hide(i);
    await flush();
    document.querySelectorAll("modal-container, bs-modal-backdrop").forEach((element) => element.remove());
    window.removeEventListener("unhandledrejection", onUnhandled);
  });

  describe("what the dialog shows", () => {
    it("shows the registry facts, the trust signals and the permissions warning, with Install and Cancel", async () => {
      serveRegistry(world.registry, registryDocument());
      service.handleLink("leapp://leapp-hello");
      const dialog = await waitForDialog();
      const text = dialog.textContent.replace(/\s+/g, " ");

      expect(text).toContain("Install the plugin leapp-hello 1.2.0?");
      expect(text).toContain("Publisher: alice (does not publish the official Leapp packages)");
      expect(text).toContain("This version published: 2026-12-01 · first published: 2025-11-16 · 3 versions · 2 maintainers");
      expect(text).toContain("Weekly downloads: 250");
      expect(text).toContain("Repository: https://github.com/alice/leapp-hello.git");
      expect(text).toContain("Says hello");
      expect(text).toContain("npm page: https://www.npmjs.com/package/leapp-hello");
      expect(text).toContain(PERMISSIONS_WARNING);
      expect(text).not.toContain("new or rarely used");
      expect(text).not.toContain("replaces the installed version");
      expect(dialogButton(dialog, "Install")).toBeTruthy();
      expect(dialogButton(dialog, "Cancel")).toBeTruthy();
    });

    it("a publisher of the official Leapp packages is said so", async () => {
      serveRegistry(world.registry, registryDocument({ version: { _npmUser: { name: "herrvilla" } } }));
      service.handleLink("leapp-hello");
      const text = (await waitForDialog()).textContent.replace(/\s+/g, " ");
      expect(text).toContain("Publisher: herrvilla (publishes the official Leapp packages)");
    });

    it("a new package with two warnings shows the low-adoption line and both warnings", async () => {
      serveRegistry(
        world.registry,
        registryDocument({
          root: { time: { created: daysAgo(10), "1.2.0": daysAgo(10) } },
          version: { dist: { tarball: "https://evil.example/leapp-hello-1.2.0.tgz" } },
        })
      );
      service.handleLink("leapp-hello");
      const text = (await waitForDialog()).textContent.replace(/\s+/g, " ");
      expect(text).toContain("This package is new or rarely used.");
      expect(text).toContain("The package is downloaded from outside the npm registry (evil.example).");
      expect(text).toContain("The npm registry publishes no sha512 checksum for this version, so the download cannot be verified.");
      expect(text).toContain(PERMISSIONS_WARNING);
    });

    it("registry text is shown as text, never as HTML", async () => {
      serveRegistry(world.registry, registryDocument({ version: { description: "<img src=x onerror=alert(1)>" } }));
      service.handleLink("leapp-hello");
      const dialog = await waitForDialog();
      expect(dialog.textContent).toContain("<img src=x onerror=alert(1)>");
      expect(dialog.querySelector("img")).toBeNull();
    });

    it("an installed version adds the replace line", async () => {
      serveRegistry(world.registry, registryDocument());
      world.fs.writeFileSync(`${PLUGINS_DIR}/leapp-hello/package.json`, pluginPackageJson("1.0.0"));
      service.handleLink("leapp-hello");
      const text = (await waitForDialog()).textContent.replace(/\s+/g, " ");
      expect(text).toContain("This replaces the installed version 1.0.0.");
    });
  });

  describe("the answer", () => {
    it("Cancel installs nothing and shows no toast", async () => {
      serveRegistry(world.registry, registryDocument());
      const before = world.fs.snapshot(PLUGINS_DIR);
      const done = service.handleLink("leapp://leapp-hello");
      dialogButton(await waitForDialog(), "Cancel").click();
      await done;

      expect(world.registry.tarballRequested()).toBe(false);
      expect(world.fs.snapshot(PLUGINS_DIR)).toEqual(before);
      expect(world.logger.shown).toEqual([]);
      expect(world.pluginManagerService.pluginContainers).toEqual([]);
    });

    it("the dialog opens with Cancel focused, so Enter cancels", async () => {
      serveRegistry(world.registry, registryDocument());
      service.handleLink("leapp-hello");
      const dialog = await waitForDialog();
      await flush();
      expect(document.activeElement.tagName).toBe("BUTTON");
      expect(document.activeElement.textContent.trim()).toBe("Cancel");
      expect(dialog.contains(document.activeElement)).toBe(true);
    });

    it("Install installs and reloads the plugin list", async () => {
      serveRegistry(world.registry, registryDocument());
      const done = service.handleLink("leapp://leapp-hello");
      dialogButton(await waitForDialog(), "Install").click();
      await done;

      expect(world.fs.readFileSync(`${PLUGINS_DIR}/leapp-hello/package.json`)).toBe(pluginPackageJson());
      expect(world.pluginManagerService.pluginContainers.map((container) => container.metadata.uniqueName)).toEqual(["leapp-hello"]);
    });

    it("a failing install is logged once with display and never rejects", async () => {
      const document = registryDocument();
      serveRegistry(world.registry, document);
      world.registry.serve(document.versions["1.2.0"].dist.tarball, () => Promise.reject(new Error("HTTP 503 tarball")));
      const done = service.handleLink("leapp-hello");
      dialogButton(await waitForDialog(), "Install").click();
      await expectAsync(done).toBeResolved();
      await flush();

      expect(world.logger.shown.filter((entry) => entry.level === LogLevel.error).map((entry) => entry.message)).toEqual(["HTTP 503 tarball"]);
      expect(unhandled).toEqual([]);
    });

    it("a link that is not a plugin is logged once with display, without a dialog", async () => {
      serveRegistry(world.registry, registryDocument({ root: { keywords: ["other"] } }));
      await expectAsync(service.handleLink("leapp-hello")).toBeResolved();
      await flush();

      expect(world.logger.shown.map((entry) => entry.message)).toEqual(["leapp-hello is not a Leapp plugin"]);
      expect(document.querySelector("app-confirmation-dialog")).toBeNull();
      expect(unhandled).toEqual([]);
    });

    it("an invalid name is logged once with display and nothing is requested", async () => {
      await service.handleLink("leapp://../evil");
      expect(world.logger.shown.map((entry) => entry.message)).toEqual(["../evil is not a valid npm package name"]);
      expect(world.registry.requests).toEqual([]);
    });
  });

  describe("the shared confirmation dialog", () => {
    it("other confirmations are unchanged: Cancel stays a link and nothing is focused", async () => {
      windowService.confirmDialog("Delete this session?", () => {});
      const dialog = await waitForDialog();
      await flush();
      expect(dialogButton(dialog, "Cancel").tagName).toBe("A");
      expect(dialog.contains(document.activeElement)).toBe(false);
    });

    it("the plugin confirmation opens on top of the Options dialog without closing it", async () => {
      modalService.show(OtherDialogComponent, { animated: false });
      await flush();
      serveRegistry(world.registry, registryDocument());
      service.installFromOptions("leapp-hello");
      await waitForDialog();
      expect(modalService.getModalsCount()).toBe(2);
      expect(document.querySelector("app-other-dialog")).not.toBeNull();
    });

    it("Options asks again for a name a link was refused for, and Cancel leaves the list unchanged", async () => {
      serveRegistry(world.registry, registryDocument());
      const link = service.handleLink("leapp-hello");
      dialogButton(await waitForDialog(), "Cancel").click();
      await link;
      await flush();

      const fromOptions = service.installFromOptions("leapp-hello");
      dialogButton(await waitForDialog(), "Cancel").click();
      await fromOptions;
      expect(world.pluginManagerService.pluginContainers).toEqual([]);
      expect(world.registry.tarballRequested()).toBe(false);
    });
  });
});

describe("AppComponent deep links", () => {
  let world: PluginWorld;
  let modalService: BsModalService;
  let service: PluginInstallService;

  /** Built without TestBed: a zoneless fixture would run ngOnInit on its own, before the doubles are set. */
  const createApp = (): any => {
    const appProvider = {
      workspaceService: { workspaceExists: () => false },
      mfaCodePrompter: undefined,
      pluginManagerService: world.pluginManagerService,
    };
    const optionsService = { colorTheme: constants.lightTheme };
    const nulls = (count: number): any[] => new Array(count).fill(undefined);
    return new (AppComponent as any)(appProvider, ...nulls(5), optionsService, ...nulls(5), service);
  };

  beforeEach(async () => {
    world = pluginWorld();
    await TestBed.configureTestingModule({ imports: [ModalModule], declarations: [ConfirmationDialogComponent] }).compileComponents();
    modalService = TestBed.inject(BsModalService);
    const appProvider = { logService: world.logService, pluginManagerService: world.pluginManagerService } as any;
    service = new PluginInstallService(appProvider, new WindowService(modalService, { currentWindow: { show: () => {} } } as any, appProvider));
  });

  afterEach(async () => {
    constants.disablePluginSystem = false;
    for (let i = modalService.getModalsCount(); i >= 1; i--) modalService.hide(i);
    await flush();
    document.querySelectorAll("modal-container, bs-modal-backdrop").forEach((element) => element.remove());
  });

  it("a PLUGIN_URL event shows the confirmation dialog", async () => {
    serveRegistry(world.registry, registryDocument());
    const listeners = new Map<string, (event: any, url: string) => void>();
    const app = createApp();
    app.appNativeService = { ipcRenderer: { on: (channel: string, listener: any) => listeners.set(channel, listener) } };
    app.pluginInstallService = service;
    constants.disablePluginSystem = false;
    app.listenForDeepLinks();

    listeners.get("PLUGIN_URL")(undefined, "leapp://leapp-hello");
    const text = (await waitForDialog()).textContent;
    expect(text).toContain("Install the plugin leapp-hello 1.2.0?");
    expect(world.registry.tarballRequested()).toBe(false);
  });

  /** ngOnInit with the deeplink file holding a plugin name; `answer` runs once the dialog is shown. */
  const startWithDeepLink = async (answer: (dialog: HTMLElement) => void): Promise<{ removed: string[]; dialogShown: boolean }> => {
    const removed: string[] = [];
    world.fs.writeFileSync(DEEPLINK_FILE, "leapp-hello");
    const app = createApp();
    app.fileService = { existsSync: (file: string) => world.fs.existsSync(file), readFileSync: (file: string) => world.fs.readFileSync(file) };
    app.appNativeService = {
      os: { homedir: () => "/home/qa" },
      path: { join: (...parts: string[]) => parts.join("/") },
      ipcRenderer: { on: () => {} },
      fs: {
        removeSync: (file: string) => {
          removed.push(file);
          world.fs.removeSync(file);
        },
      },
    };
    app.appProviderService = { pluginManagerService: world.pluginManagerService };
    app.pluginManagerService = world.pluginManagerService;
    app.pluginInstallService = service;
    app.awsSsoRoleService = { setAwsIntegrationDelegate: () => {} };
    app.windowService = { blockDevToolInProductionMode: () => {} };
    app.createFoldersIfMissing = () => {};
    app.retroCompatibilityService = { applyWorkspaceMigrations: async () => {} };
    app.showCredentialBackupMessageIfNeeded = () => {};
    app.listenForDeepLinks = () => {};
    app.updaterService = { start: () => {} };
    app.timerService = { start: () => {} };
    app.loggingService = { log: () => {} };
    app.teamService = {
      syncingWorkspaceState: { subscribe: () => {} },
      setCurrentWorkspace: async () => {},
      signedInUserState: { getValue: () => {} },
    };
    app.behaviouralSubjectService = { sessions: [], fetchingIntegrationState$: { subscribe: () => {} } };
    app.extensionWebsocketService = { bootstrap: () => {} };
    app.remoteProceduresServer = { startServer: () => {} };
    app.analyticsService = { init: () => {} };
    app.router = { navigate: async () => true };
    constants.disablePluginSystem = false;

    const started = app.ngOnInit();
    const dialog = await waitForDialog().catch(() => undefined);
    if (dialog) {
      expect(world.registry.tarballRequested()).toBe(false);
      answer(dialog);
    }
    await started;
    return { removed, dialogShown: dialog !== undefined };
  };

  it("at startup the dialog comes before any install; Cancel installs nothing and the file is removed", async () => {
    serveRegistry(world.registry, registryDocument());
    const { removed, dialogShown } = await startWithDeepLink((dialog) => dialogButton(dialog, "Cancel").click());
    expect(dialogShown).toBe(true);
    expect(world.registry.tarballRequested()).toBe(false);
    expect(world.fs.existsSync(`${PLUGINS_DIR}/leapp-hello`)).toBe(false);
    expect(removed).toEqual([DEEPLINK_FILE]);
    expect(world.fs.existsSync(DEEPLINK_FILE)).toBe(false);
  });

  it("at startup Install installs the plugin and the file is removed", async () => {
    serveRegistry(world.registry, registryDocument());
    const { removed, dialogShown } = await startWithDeepLink((dialog) => dialogButton(dialog, "Install").click());
    expect(dialogShown).toBe(true);
    expect(world.pluginManagerService.pluginContainers.map((container) => container.metadata.uniqueName)).toEqual(["leapp-hello"]);
    expect(removed).toEqual([DEEPLINK_FILE]);
  });

  it("at startup an error still removes the file", async () => {
    const { removed, dialogShown } = await startWithDeepLink(() => undefined);
    expect(dialogShown).toBe(false);
    expect(world.logger.shown.map((entry) => entry.message)).toEqual(["HTTP 404 https://registry.npmjs.org/leapp-hello"]);
    expect(removed).toEqual([DEEPLINK_FILE]);
  });
});

describe("Options → Plugins", () => {
  // other specs switch the plugin system off (shared constants), which hides the Plugins tab
  let pluginSystemWasDisabled: boolean;
  beforeEach(() => {
    pluginSystemWasDisabled = constants.disablePluginSystem;
    constants.disablePluginSystem = false;
  });
  afterEach(() => (constants.disablePluginSystem = pluginSystemWasDisabled));

  it("the add button asks first; Cancel leaves the list unchanged", async () => {
    const world = pluginWorld();
    serveRegistry(world.registry, registryDocument());
    const asked: { message: string; options: any }[] = [];
    const windowService = {
      openExternalUrl: () => {},
      confirmDialog: (message: string, callback: (answer: string) => void, _confirm: string, _cancel: string, options: any) => {
        asked.push({ message, options });
        callback(constants.confirmClosed);
      },
    };
    const harness = await configure(OptionsDialogComponent, {
      windowService,
      before: (core) => {
        core.pluginManagerService = world.pluginManagerService as any;
        core.logService = world.logService as any;
      },
    });
    await openTab(harness.fixture, "Plugins");
    const root = nativeOf(harness);
    const input = root.querySelector('input[formControlName="pluginDeepLink"]') as HTMLInputElement;
    input.value = "leapp-hello";
    input.dispatchEvent(new Event("input"));
    (input.parentElement.querySelector("button") as HTMLButtonElement).click();
    await flush();
    await settle(harness.fixture);

    expect(asked.length).toBe(1);
    expect(asked[0].message).toContain("Install the plugin <b>leapp-hello</b> 1.2.0?");
    expect(asked[0].options).toEqual({ defaultCancel: true, keepOtherModals: true });
    expect(world.registry.tarballRequested()).toBe(false);
    expect(harness.component.pluginList).toEqual([]);
  });
});
