import { TestBed } from "@angular/core/testing";

import { AppService } from "./app.service";
import { mustInjected } from "../../base-injectables";

describe("AppService", () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [AppService].concat(mustInjected()),
    })
  );

  it("should be created", () => {
    const service: AppService = TestBed.inject(AppService);
    expect(service).toBeTruthy();
  });
});

describe("AppService: issue and feature texts", () => {
  const NOT_FOUND = "not found (not installed, or not in the PATH)";
  let toasts: string[];
  let commands: string[];

  // the constructor looks for the two programs: "undefined" is a program that is not there
  const create = (cli: string | undefined, plugin: string | undefined): AppService => {
    toasts = [];
    commands = [];
    const execute = async (command: string): Promise<string> => {
      commands.push(command);
      const output = command.startsWith("aws ") ? cli : plugin;
      if (output === undefined) {
        throw new Error("command not found");
      }
      return output;
    };
    return new AppService(
      { app: { getVersion: () => "0.26.2" } } as any,
      undefined,
      undefined,
      { executeService: { execute }, logService: { log: () => {} } } as any,
      { toast: (message: string) => toasts.push(message) } as any
    );
  };
  const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
  const rows = (body: string): string[] => body.split("\n").filter((line) => /^\| (SsmPluginVersion|Awscli) /.test(line));

  for (const [name, cli, plugin, cliText, pluginText, toast] of [
    ["both programs are there", "aws-cli/2.31.0", "1.2.7\n", "aws-cli/2.31.0", "1.2.7", undefined],
    ["the AWS CLI is missing", undefined, "1.2.7\n", NOT_FOUND, "1.2.7", "AWS CLI version"],
    ["the plugin is missing", "aws-cli/2.31.0", undefined, "aws-cli/2.31.0", NOT_FOUND, "Session Manager Plugin version"],
    ["both are missing", undefined, undefined, NOT_FOUND, NOT_FOUND, "AWS CLI version"],
  ] as [string, string | undefined, string | undefined, string, string, string | undefined][]) {
    it(`when ${name} the issue and feature texts say it, with the same toasts as before`, async () => {
      const service = create(cli, plugin);
      await settled();

      const expected = [`| SsmPluginVersion | ${pluginText} |`, `| Awscli | ${cliText}`];
      expect(rows(service.issueBody ?? "")).toEqual(expected);
      expect(rows(service.featureBody ?? "")).toEqual(expected);
      expect(commands).toEqual(["aws --version", "session-manager-plugin --version"]);
      expect(toasts.map((message) => message.match(/AWS CLI version|Session Manager Plugin version/)?.[0])).toEqual(toast ? [toast] : []);
    });
  }

  it("before the check at start has finished the texts do not claim that a program is missing", async () => {
    const service = create("aws-cli/2.31.0", "1.2.7");
    expect(rows(service.issueBody ?? "")).toEqual(["| SsmPluginVersion | not checked yet |", "| Awscli | not checked yet"]);
    await settled();
  });
});
