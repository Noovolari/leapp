import { describe, expect, jest, test } from "@jest/globals";
import Version from "./version";
import { oclifTestConfig } from "../../test/oclif-test-config";

describe("Version", () => {
  test("prints the versions, the beSharp copyright and the maintainer, never Noovolari", async () => {
    const cliProviderService = { logService: { getCoreVersion: () => "test-core" } } as any;

    const command = new Version([], oclifTestConfig);
    (command as any).cliProviderService = cliProviderService;
    command.log = jest.fn();
    const cliVersion = require("../../package.json").version;

    await command.run();

    expect(command.log).toHaveBeenCalledWith(
      `Leapp Cli\nVersion ${cliVersion} (Core: test-core)\n© 2026 beSharp spa\nMaintained by beSharp — https://www.besharp.it`
    );
    expect(JSON.stringify((command.log as any).mock.calls).toLowerCase()).not.toContain("noovolari");
  });
});
