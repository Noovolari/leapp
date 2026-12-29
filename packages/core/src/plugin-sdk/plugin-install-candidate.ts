/** What the npm registry says about a plugin before it is installed: shown to the user, who decides. */
export interface PluginInstallCandidate {
  packageName: string;
  version: string;
  description: string;
  publisher: string;
  officialPublisher: boolean;
  publishedAt: string | undefined;
  firstPublishedAt: string | undefined;
  versionCount: number;
  maintainerCount: number;
  repositoryUrl: string | undefined;
  weeklyDownloads: number | undefined;
  lowAdoption: boolean;
  npmUrl: string;
  tarballUrl: string;
  integrity: string | undefined;
  warnings: string[];
  installedVersion: string | undefined;
}

export type PluginInstallSource = "link" | "options";
