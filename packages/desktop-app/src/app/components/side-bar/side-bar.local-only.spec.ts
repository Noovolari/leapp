import { NO_ERRORS_SCHEMA } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { MatMenuModule, MatMenuTrigger } from "@angular/material/menu";
import { OverlayContainer } from "@angular/cdk/overlay";
import { RouterTestingModule } from "@angular/router/testing";
import Segment, { GlobalFilters } from "@noovolari/leapp-core/models/segment";
import { SegmentService } from "@noovolari/leapp-core/services/segment-service";
import { segmentFilter, SideBarComponent, sidebarHighlight } from "./side-bar.component";
import { globalFilterGroup, globalSegmentFilter } from "../command-bar/command-bar.component";
import { mustInjected } from "../../../base-injectables";
import { AppProviderService } from "../../services/app-provider.service";
import { TeamService } from "../../services/team-service-stub";

// The side bar of the local-only app, with the real segment service and the team stub that ships.

const filters = (): GlobalFilters => ({
  searchFilter: "",
  dateFilter: true,
  pinnedFilter: false,
  providerFilter: [],
  profileFilter: [],
  regionFilter: [],
  integrationFilter: [],
  typeFilter: [],
});

describe("local-only side bar", () => {
  let fixture: ComponentFixture<SideBarComponent>;
  let sessionsPanel: HTMLElement;

  const clean = (text: string): string => text.replace(/\s+/g, " ").trim();
  const items = (): HTMLElement[] => [...fixture.nativeElement.querySelectorAll("mat-list-item")];
  const labels = (): string[] => items().map((item) => clean(item.textContent));
  const click = (label: string): void => {
    items()
      .find((item) => clean(item.textContent) === label)
      .click();
    fixture.detectChanges();
  };
  const highlighted = (): string[] =>
    items()
      .filter((item) => item.classList.contains("selected-segment"))
      .map((item) => clean(item.textContent));

  beforeEach(async () => {
    // resetFilters() reads the sessions panel of the main layout
    sessionsPanel = document.createElement("div");
    sessionsPanel.className = "sessions filtered";
    document.body.appendChild(sessionsPanel);

    const segments: Segment[] = [{ name: "Production", filterGroup: { ...filters(), searchFilter: "prod" } }];
    const provider = {
      behaviouralSubjectService: { sessions: [], unselectSessions: () => {} },
      segmentService: new SegmentService({ getSegments: () => segments } as any),
      teamService: new (TeamService as any)(),
      windowService: { openExternalUrl: () => {} },
    };
    globalFilterGroup.next(filters());

    await TestBed.configureTestingModule({
      declarations: [SideBarComponent],
      imports: [MatMenuModule, RouterTestingModule],
      // the integration bar has its own specs: here it is a plain element that shows the inputs it receives
      schemas: [NO_ERRORS_SCHEMA],
      providers: [].concat(mustInjected().concat({ provide: AppProviderService, useValue: provider })),
    }).compileComponents();
    fixture = TestBed.createComponent(SideBarComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    sessionsPanel.remove();
    fixture.destroy();
    // module-level subjects: a selected segment left here breaks the next side bar that has no segments
    sidebarHighlight.next({ showAll: true, showPinned: false, selectedSegment: -1 });
    segmentFilter.next([]);
  });

  it("starts with All Sessions, then Pinned, the integrations and the saved segments", () => {
    expect(labels()).toEqual(["All Sessions", "Pinned", "Production"]);

    const order = [...fixture.nativeElement.querySelectorAll("mat-list-item, app-integration-bar, mat-panel-title")].map((element) =>
      element.tagName === "APP-INTEGRATION-BAR" ? "integrations" : clean(element.textContent)
    );
    expect(order).toEqual(["All Sessions", "Pinned", "integrations", "Saved segments", "Production"]);
  });

  it("offers no workspace selector and no workspace menu entry", () => {
    fixture.debugElement.queryAll(By.directive(MatMenuTrigger)).forEach((trigger) => trigger.injector.get(MatMenuTrigger).openMenu());
    fixture.detectChanges();
    const shown = clean(fixture.nativeElement.textContent + " " + TestBed.inject(OverlayContainer).getContainerElement().textContent);

    const removed = ["Local workspace", "Sign-in Workspace", "Manage Workspaces", "Lock", "What's a workspace?", "Settings..."];
    expect(removed.filter((entry) => shown.includes(entry))).toEqual([]);
  });

  it("shows no cloud connection status", () => {
    expect(fixture.nativeElement.querySelectorAll("app-sync-pro-widget").length).toBe(0);
  });

  it("All Sessions and Pinned still filter and highlight", () => {
    click("Pinned");
    expect(highlighted()).toEqual(["Pinned"]);
    expect(globalFilterGroup.value.pinnedFilter).toBe(true);

    click("All Sessions");
    expect(highlighted()).toEqual(["All Sessions"]);
    expect(sessionsPanel.classList.contains("filtered")).toBe(false);
  });

  it("a saved segment still applies its filters and is highlighted", () => {
    click("Production");
    expect(highlighted()).toEqual(["Production"]);
    expect(globalSegmentFilter.value.name).toBe("Production");
    expect(globalSegmentFilter.value.filterGroup.searchFilter).toBe("prod");
  });

  it("the integration bar is still told the workspace is not a team one, so add and edit stay available", () => {
    expect(fixture.nativeElement.querySelector("app-integration-bar").isTeamWorkspace).toBe(false);
  });
});
