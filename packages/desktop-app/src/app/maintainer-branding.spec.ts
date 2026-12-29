import { NO_ERRORS_SCHEMA } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { provideHttpClient } from "@angular/common/http";
import { provideHttpClientTesting } from "@angular/common/http/testing";
import { BsModalService } from "ngx-bootstrap/modal";
import { constants } from "@noovolari/leapp-core/models/constants";
import { Workspace } from "@noovolari/leapp-core/models/workspace";
import { LeappNotification, LeappNotificationType } from "@noovolari/leapp-core/models/notification";
import { NotificationService } from "@noovolari/leapp-core/services/notification-service";
import { AppService } from "./services/app.service";
import { CommandBarComponent } from "./components/command-bar/command-bar.component";
import { mustInjected } from "../base-injectables";
import { AppProviderService } from "./services/app-provider.service";
import { AppNativeService } from "./services/app-native.service";
import { OptionsService } from "./services/options.service";
import { WindowService } from "./services/window.service";

const NOT_FOUND = "not found (not installed, or not in the PATH)";
const details = (plugin: string, cli: string): string =>
  `### Details:\n| Leapp Version | 0.26.2 |\n| --- | --- |\n| SsmPluginVersion | ${plugin} |\n| Platform | ${process.platform} |\n| Awscli | ${cli}\n`;
const issueBody = (plugin: string, cli: string): string =>
  "### Description:\n> Please include a detailed description of the issue (and an image or screen recording, if applicable)\n\n\n" +
  details(plugin, cli);
const featureBody = (plugin: string, cli: string): string =>
  "### Description:\n> Please include a detailed description of the feature you'd like to propose (and an image or screen recording, if applicable)\n\n\n" +
  details(plugin, cli);
const closureNotice = (read: boolean): LeappNotification =>
  new LeappNotification(
    "noovolari-1000",
    LeappNotificationType.info,
    "Noovolari important communication",
    "Read more",
    "",
    read,
    "https://blog.leapp.cloud/noovolari-has-officially-come-to-an-end",
    "medal",
    true
  );

describe("maintainer branding: About box", () => {
  it("About names beSharp as copyright holder and maintainer, and never Noovolari", () => {
    (window as any).__dirname = "";
    const boxes: any[] = [];
    const native = { app: { getVersion: () => "0.26.2" }, dialog: { showMessageBox: (options: any) => boxes.push(options) } };
    const provider = { logService: { getCoreVersion: () => "0.23.0", log: () => {} } };
    const service = new AppService(
      native as any,
      { getCurrentWindow: () => ({ show: () => {} }) } as any,
      undefined,
      provider as any,
      { toast: () => {} } as any
    );

    service.about();

    expect(boxes.length).toBe(1);
    expect(boxes[0].message).toBe("Leapp\nVersion 0.26.2 (Core: 0.23.0)\n© 2026 beSharp spa\nMaintained by beSharp — https://www.besharp.it");
    expect(boxes[0].message.toLowerCase()).not.toContain("noovolari");
  });
});

describe("maintainer branding: command bar", () => {
  let fixture: ComponentFixture<CommandBarComponent>;
  let stored: LeappNotification[];
  let shown: any[];
  let opened: string[];
  let programs: { cli?: string; plugin?: string };

  const create = async (initial: LeappNotification[]): Promise<CommandBarComponent> => {
    stored = initial;
    shown = [];
    opened = [];
    const execute = async (command: string): Promise<string> => {
      const version = command.startsWith("aws ") ? programs.cli : programs.plugin;
      if (!version) {
        throw new Error("command not found");
      }
      return version;
    };
    const repository = {
      getProfiles: () => [],
      getColorTheme: () => constants.darkTheme,
      getNotifications: () => stored,
      setNotifications: (notifications: LeappNotification[]) => (stored = notifications),
    };
    const provider = {
      behaviouralSubjectService: { sessions: [], sessions$: { subscribe: () => ({ unsubscribe: () => {} }) } },
      sessionManagementService: { updateSessions: () => {} },
      repository,
      awsCoreService: { getRegions: () => [] },
      namedProfileService: { getNamedProfiles: () => [] },
      teamService: {
        signedInUserState: { subscribe: () => ({ unsubscribe: () => {} }) },
        workspacesState: { subscribe: () => ({ unsubscribe: () => {} }) },
        getKeychainCurrentWorkspace: async () => "remoteWorkspace",
      },
      notificationService: new NotificationService(repository as any),
      executeService: { execute },
      logService: { log: () => {} },
    };
    const native = {
      process: { platform: "darwin", env: {} },
      os: { homedir: () => "/home/qa" },
      fs: { existsSync: () => false, mkdirSync: () => {}, readFileSync: () => "", writeFileSync: () => {} },
      ipcRenderer: { on: () => {} },
      app: { getVersion: () => "0.26.2" },
    };
    await TestBed.configureTestingModule({
      declarations: [CommandBarComponent],
      // the bell menu renders inline without MatMenuModule, so its items can be read without opening it
      schemas: [NO_ERRORS_SCHEMA],
      providers: [].concat(
        mustInjected().concat([
          provideHttpClient(),
          provideHttpClientTesting(),
          { provide: AppProviderService, useValue: provider },
          // the real one: it writes the texts of the issue links
          {
            provide: AppService,
            useFactory: () => new AppService(native as any, undefined, undefined, provider as any, { toast: () => {} } as any),
          },
          { provide: AppNativeService, useValue: native },
          {
            provide: WindowService,
            useValue: {
              openExternalUrl: (url: string) => opened.push(url),
              getCurrentWindow: () => ({ show: () => {}, isFullScreen: () => false }),
            },
          },
          { provide: OptionsService, useValue: { colorTheme: "dark-theme", workspaceService: { getWorkspace: () => new Workspace() } } },
          {
            provide: BsModalService,
            useValue: { show: (c: any, config: any) => shown.push({ c, config }), getModalsCount: () => 0, hide: () => {} },
          },
        ])
      ),
    }).compileComponents();
    fixture = TestBed.createComponent(CommandBarComponent);
    return fixture.componentInstance;
  };

  // the check of the two programs, started by the AppService constructor, has finished
  const programsChecked = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

  beforeEach(() => (programs = { cli: "2.0", plugin: "1.2.0" }));
  afterEach(() => jasmine.clock().uninstall());

  it("a fresh workspace opens no modal within 10 s and lists no Noovolari notification", async () => {
    jasmine.clock().install();
    const component = await create([]);
    jasmine.clock().tick(10_000);

    expect(shown).toEqual([]);
    expect(component.notifications.filter((n) => JSON.stringify(n).toLowerCase().includes("noovolari"))).toEqual([]);
    expect(stored.filter((n) => JSON.stringify(n).toLowerCase().includes("noovolari"))).toEqual([]);
  });

  for (const read of [false, true]) {
    it(`a stored closure notice (read: ${read}) is not listed and is dropped from the stored list`, async () => {
      jasmine.clock().install();
      const component = await create([closureNotice(read)]);
      jasmine.clock().tick(10_000);

      expect(component.notifications.map((n) => n.uuid)).not.toContain("noovolari-1000");
      expect(stored.map((n) => n.uuid)).not.toContain("noovolari-1000");
      expect(shown).toEqual([]);
    });
  }

  for (const [name, initial] of [
    ["a fresh workspace", []],
    ["a stored closure notice", [closureNotice(false)]],
  ] as [string, LeappNotification[]][]) {
    it(`with ${name} the bell menu holds only What's new, Getting started, Open an Issue and Request a Feature`, async () => {
      await create(initial);
      fixture.detectChanges();
      await fixture.whenStable();
      const items = [...fixture.nativeElement.querySelectorAll(".notification-menu-item")].map((item) =>
        item.textContent.replace(/\s+/g, " ").trim()
      );
      expect(items).toEqual(["What's new", "Getting started", "Open an Issue", "Request a Feature"]);
    });
  }

  it("Open an Issue opens the Noovolari/leapp issues with the same label and body", async () => {
    const component = await create([]);
    await programsChecked();
    component.openAnIssue();
    expect(opened).toEqual([`https://github.com/Noovolari/leapp/issues/new?labels=bug&body=${encodeURIComponent(issueBody("1.2.0", "2.0"))}`]);
  });

  it("Request a Feature opens a Noovolari/leapp issue with the enhancement label and the feature body", async () => {
    await create([]);
    fixture.detectChanges();
    await programsChecked();
    const button = fixture.debugElement
      .queryAll(By.css(".notification-menu-item"))
      .find((item) => item.nativeElement.textContent.includes("Request a Feature"));
    expect(button).toBeDefined();
    // not a native click: here the menu renders inside the filter form, and the click would submit it and reload the page
    button?.triggerEventHandler("click");
    expect(opened).toEqual([
      `https://github.com/Noovolari/leapp/issues/new?labels=enhancement&body=${encodeURIComponent(featureBody("1.2.0", "2.0"))}`,
    ]);
  });

  it("without the AWS CLI and the plugin every bell entry is enabled and the issue texts say what is missing", async () => {
    programs = {};
    await create([]);
    fixture.detectChanges();
    await programsChecked();
    const items = fixture.debugElement.queryAll(By.css(".notification-menu-item"));
    expect(items.map((item) => item.nativeElement.disabled)).toEqual([false, false, false, false]);

    items[2].triggerEventHandler("click");
    items[3].triggerEventHandler("click");
    expect(opened).toEqual([
      `https://github.com/Noovolari/leapp/issues/new?labels=bug&body=${encodeURIComponent(issueBody(NOT_FOUND, NOT_FOUND))}`,
      `https://github.com/Noovolari/leapp/issues/new?labels=enhancement&body=${encodeURIComponent(featureBody(NOT_FOUND, NOT_FOUND))}`,
    ]);
  });
});
