import { EventEmitter, Injectable } from "@angular/core";
import { FormControl, FormGroup } from "@angular/forms";
import { AppNativeService } from "./app-native.service";
import { AppProviderService } from "./app-provider.service";
import { MatMenuTrigger } from "@angular/material/menu";
import { WindowService } from "./window.service";
import { BsModalService } from "ngx-bootstrap/modal";
import { LogService, LoggedEntry, LogLevel, LoggedException } from "@noovolari/leapp-core/services/log-service";
import { OperatingSystem, osMap } from "@noovolari/leapp-core/models/operating-system";
import { constants } from "@noovolari/leapp-core/models/constants";
import { LeappBaseError } from "@noovolari/leapp-core/errors/leapp-base-error";
import { LeappLinkError } from "@noovolari/leapp-core/errors/leapp-link-error";
import { MessageToasterService, ToastLevel } from "./message-toaster.service";

@Injectable({
  providedIn: "root",
})
export class AppService {
  profileOpen: EventEmitter<boolean> = new EventEmitter<boolean>();

  awsSsmPluginVersion: string;
  awsCliVersion: string;

  private programsChecked = false;

  /* Is used to detect if application is in compact or full mode */
  private triggers: MatMenuTrigger[];

  /* This service is defined to provide different app wide methods as utilities */
  private logService: LogService;

  constructor(
    private appNativeService: AppNativeService,
    private windowService: WindowService,
    private modalService: BsModalService,
    private appProviderService: AppProviderService,
    private messageToasterService: MessageToasterService
  ) {
    this.triggers = [];

    this.logService = appProviderService.logService;

    // Global Configure logger
    if (this.appNativeService.log) {
      const logPaths = {
        [OperatingSystem.mac]: `${this.appNativeService.process.env.HOME}/Library/Logs/${constants.appName}/log.electronService.log`,
        [OperatingSystem.linux]: `${this.appNativeService.process.env.HOME}/.config/${constants.appName}/logs/log.electronService.log`,
        [OperatingSystem.windows]: `${this.appNativeService.process.env.USERPROFILE}\\AppData\\Roaming\\${constants.appName}\\log.electronService.log`,
      };

      this.appNativeService.log.transports.console.format = "[{y}-{m}-{d} {h}:{i}:{s}.{ms}] [{processType}] {text}";
      this.appNativeService.log.transports.file.format = "[{y}-{m}-{d} {h}:{i}:{s}.{ms}] [{level}] [{processType}] {text}";
      // the node entry reads the app name from the nearest package.json, which a dev run may not have
      this.appNativeService.log.transports.file.setAppName(constants.appName);
      this.appNativeService.log.transports.file.resolvePathFn = () => logPaths[this.detectOs()];
      // the node entry would print [node]; keep the [renderer] tag the log has always had
      this.appNativeService.log.variables.processType = "renderer";
    }

    this.getMetadata();
  }

  get issueBody(): string {
    return this.reportBody("Please include a detailed description of the issue");
  }

  get featureBody(): string {
    return this.reportBody("Please include a detailed description of the feature you'd like to propose");
  }

  // TODO: get directly from AppNativeService
  /**
   * Return the app object from node
   */
  getApp(): any {
    return this.appNativeService.app;
  }

  // TODO: get directly from AppNativeService
  getMenu(): any {
    return this.appNativeService.menu;
  }

  isTouchIdAvailable(): boolean {
    try {
      return this.appNativeService.systemPreferences.canPromptTouchID();
    } catch (err) {
      return false;
    }
  }

  usePromptId(): Promise<any> {
    try {
      return this.appNativeService.systemPreferences.promptTouchID("unlock");
    } catch (err) {
      this.logService.log(new LoggedEntry("Touch ID error", this, LogLevel.error, true));
    }
  }

  isDarkMode(): boolean {
    return this.appNativeService.nativeTheme.shouldUseDarkColors;
  }

  /**
   * Return the dialog native object
   */
  getDialog(): any {
    return this.appNativeService.dialog;
  }

  /**
   * Return the type of OS in human-readable form
   */
  detectOs(): OperatingSystem {
    const os = this.appNativeService.os.platform();
    return osMap[os];
  }

  /**
   * Quit the app
   */
  quit(): void {
    this.appNativeService.app.exit(0);
  }

  /**
   * Restart the app
   */
  restart(): void {
    this.appNativeService.app.relaunch();
    this.appNativeService.app.exit(0);
  }

  async logout(): Promise<void> {
    try {
      // Clear all extra data
      const getAppPath = this.appNativeService.path.join(this.appNativeService.app.getPath("appData"), constants.appName);
      // rimraf 4+ expands wildcards only with glob: true
      this.appNativeService.rimraf.sync(getAppPath + "/Partitions/leapp*", { glob: true });

      // Cleaning Library Electron Cache
      await this.appNativeService.session.defaultSession.clearStorageData();

      // Clean localStorage
      localStorage.clear();

      this.logService.log(new LoggedEntry("Cache and configuration file cleaned.", this, LogLevel.success, true));

      // Restart
      setTimeout(() => {
        this.restart();
      }, 2000);
    } catch (err) {
      this.logService.log(new LoggedEntry("Leapp has an error re-creating your configuration file and cache.", this, LogLevel.error, true));
    }
  }

  /**
   * Return the semantic version object for version checks and operation
   *
   * @returns the semver object
   */
  semVer(): any {
    return this.appNativeService.semver;
  }

  /**
   * Copy the selected text to clipboard
   *
   * @param text - the element to copy to clipboard
   */
  copyToClipboard(text: string): void {
    const selBox = document.createElement("textarea");
    selBox.style.position = "fixed";
    selBox.style.left = "0";
    selBox.style.top = "0";
    selBox.style.opacity = "0";
    selBox.value = text;
    document.body.appendChild(selBox);
    selBox.focus();
    selBox.select();
    document.execCommand("copy");
    document.body.removeChild(selBox);
  }

  /**
   * Useful to validate all form field at once if needed
   *
   * @param formGroup - the form formGroup
   */
  validateAllFormFields(formGroup: FormGroup): void {
    Object.keys(formGroup.controls).forEach((field) => {
      const control = formGroup.get(field);
      if (control instanceof FormControl) {
        control.markAsTouched({ onlySelf: true });
      } else if (control instanceof FormGroup) {
        this.validateAllFormFields(control);
      }
    });
  }

  /**
   * To use EC2 services with the client you need to change the
   * request header because the origin for electron app is of type file
   */
  setFilteringForEc2Calls(): void {
    // Modify the user agent for all requests to the following urls.
    const filter = { urls: ["https://*.amazonaws.com/"] };
    this.appNativeService.session.defaultSession.webRequest.onBeforeSendHeaders(filter, (details, callback) => {
      details.requestHeaders["Origin"] = "http://localhost:4200";
      callback({ cancel: false, requestHeaders: details.requestHeaders });
    });
  }

  /**
   * Create a new invisible browser window
   *
   * @param url - the url to point to launch the window with the protocol, it can also be a file://
   * @returns return a new browser window
   */
  newInvisibleWindow(url: string): void {
    const win = new this.appNativeService.browserWindow({ width: 1, height: 1, show: false });
    win.loadURL(url);
    return win;
  }

  /**
   * Standard parsing of a json JWT token without library
   *
   * @param token - a string token
   * @returns the json object decoded
   */
  parseJwt(token: string): any {
    const base64Url = token.split(".")[1];
    const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split("")
        .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
        .join("")
    );
    return JSON.parse(jsonPayload);
  }

  closeModal(): void {
    (this.modalService as any).loaders.forEach((loader) => loader.instance.hide());
  }

  about(): void {
    const version = this.getApp().getVersion();
    const coreVersion = this.appProviderService.logService.getCoreVersion();
    this.windowService.getCurrentWindow().show();
    this.getDialog().showMessageBox({
      icon: __dirname + `/assets/images/Leapp.png`,
      message:
        `Leapp\nVersion ${version} (Core: ${coreVersion})\n${constants.copyrightNotice}\n` +
        `Maintained by ${constants.maintainerName} — ${constants.maintainerUrl}`,
      buttons: ["Ok"],
    });
  }

  setMenuTrigger(trigger: MatMenuTrigger): void {
    this.triggers.push(trigger);
  }

  closeAllMenuTriggers(): void {
    this.triggers.forEach((t) => {
      t.closeMenu();
    });
    this.triggers = [];
  }

  getMetadata() {
    const printError = (error) => {
      this.appProviderService.logService.log(new LoggedException(error.toString(), this, LogLevel.error, false, error.stack));
      if ((error as LeappBaseError).severity === LogLevel.error) {
        if ((error as LeappLinkError).link === undefined || (error as LeappLinkError).link === null) {
          this.messageToasterService.toast(error.toString(), ToastLevel.error, "");
        } else {
          this.messageToasterService.toast(error.toString(), ToastLevel.error, "", (error as LeappLinkError).link);
        }
      }
    };

    // both programs are always looked for, so the issue text can name each missing one; only the first error is shown
    this.getAwsCliVersion()
      .then(
        () => this.getSessionManagerPluginVersion().catch(printError),
        (error) => {
          printError(error);
          return this.getSessionManagerPluginVersion().catch(() => {});
        }
      )
      .finally(() => (this.programsChecked = true));
  }

  private async getAwsCliVersion(): Promise<void> {
    if (!this.awsCliVersion) {
      try {
        this.awsCliVersion = await this.appProviderService.executeService.execute("aws --version");
      } catch (_) {
        throw new LeappLinkError(
          "https://docs.leapp.cloud/latest/troubleshooting/faq/",
          this,
          "An error occurred getting AWS CLI version. Please check if it is installed and <span class='link'>add a symlink</span> following the documentation."
        );
      }
    }
  }

  private async getSessionManagerPluginVersion(): Promise<void> {
    if (!this.awsSsmPluginVersion) {
      try {
        const sessionManagerPluginVersion = await this.appProviderService.executeService.execute("session-manager-plugin --version");
        this.awsSsmPluginVersion = sessionManagerPluginVersion.replace(/(\r\n|\n|\r)/gm, "");
      } catch (error) {
        throw new LeappLinkError(
          "https://docs.leapp.cloud/latest/built-in-features/aws-ec2-connect/",
          this,
          "An error occurred getting AWS Session Manager Plugin version. <span class='link'>Click here to follow the instructions on the docs</span> and solve the issue."
        );
      }
    }
  }

  private reportBody(description: string): string {
    // a program is "not found" only once it has been looked for
    const missing = this.programsChecked ? "not found (not installed, or not in the PATH)" : "not checked yet";
    return `### Description:
> ${description} (and an image or screen recording, if applicable)


### Details:
| Leapp Version | ${this.appNativeService.app.getVersion()} |
| --- | --- |
| SsmPluginVersion | ${this.awsSsmPluginVersion || missing} |
| Platform | ${process.platform} |
| Awscli | ${this.awsCliVersion || missing}
`;
  }
}
