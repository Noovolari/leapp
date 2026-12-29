import { Injectable } from "@angular/core";
import { constants } from "@noovolari/leapp-core/models/constants";
import { PluginInstallCandidate, PluginInstallSource } from "@noovolari/leapp-core/plugin-sdk/plugin-install-candidate";
import { LoggedException, LogLevel } from "@noovolari/leapp-core/services/log-service";
import { AppProviderService } from "./app-provider.service";
import { WindowService } from "./window.service";
import { escapeHtml } from "./escape-html";

const day = (isoDate: string | undefined): string => (isoDate ? escapeHtml(isoDate.substring(0, 10)) : "unknown");

/** The confirmation text: every value from the registry goes in through escapeHtml. */
export const pluginInstallMessage = (candidate: PluginInstallCandidate): string => {
  const publisherNote = candidate.officialPublisher ? "publishes the official Leapp packages" : "does not publish the official Leapp packages";
  let message =
    `Install the plugin <b>${escapeHtml(candidate.packageName)}</b> ${escapeHtml(candidate.version)}?<br><br>` +
    `Publisher: ${escapeHtml(candidate.publisher)} (${publisherNote})<br>` +
    `This version published: ${day(candidate.publishedAt)} · first published: ${day(candidate.firstPublishedAt)} · ` +
    `${candidate.versionCount} versions · ${candidate.maintainerCount} maintainers<br>` +
    `Weekly downloads: ${candidate.weeklyDownloads ?? "unknown"}<br>` +
    `Repository: ${candidate.repositoryUrl ? escapeHtml(candidate.repositoryUrl) : "none declared"}<br>` +
    `${escapeHtml(candidate.description)}<br>` +
    `npm page: ${escapeHtml(candidate.npmUrl)}`;
  if (candidate.lowAdoption) {
    message += "<br><br><b>This package is new or rarely used.</b>";
  }
  for (const warning of candidate.warnings) {
    message += `<br><b>${escapeHtml(warning)}</b>`;
  }
  if (candidate.installedVersion) {
    message += `<br><br>This replaces the installed version ${escapeHtml(candidate.installedVersion)}.`;
  }
  return (
    message +
    "<br><br><b>A plugin runs with your permissions and can read your cloud credentials and the files on this computer.</b> " +
    "Install it only if you trust its author."
  );
};

/** Asks the user before any plugin install (from a leapp:// link or from Options) and logs every failure once. */
@Injectable({ providedIn: "root" })
export class PluginInstallService {
  constructor(private appProviderService: AppProviderService, private windowService: WindowService) {}

  handleLink(input: string): Promise<void> {
    return this.request(input, "link");
  }

  installFromOptions(input: string): Promise<void> {
    return this.request(input, "options");
  }

  private async request(input: string, source: PluginInstallSource): Promise<void> {
    try {
      await this.appProviderService.pluginManagerService.requestInstall(input, source, (candidate) => this.confirm(candidate));
    } catch (error) {
      const logged = error instanceof LoggedException ? error : new LoggedException(error?.message ?? String(error), this, LogLevel.error, true);
      this.appProviderService.logService.log(logged);
    }
  }

  private confirm(candidate: PluginInstallCandidate): Promise<boolean> {
    return new Promise((resolve) =>
      this.windowService.confirmDialog(
        pluginInstallMessage(candidate),
        (answer: string) => resolve(answer === constants.confirmed),
        "Install",
        "Cancel",
        {
          defaultCancel: true,
          keepOtherModals: true,
        }
      )
    );
  }
}
