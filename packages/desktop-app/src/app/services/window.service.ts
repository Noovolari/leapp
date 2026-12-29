import { Injectable } from "@angular/core";
import { AppNativeService } from "./app-native.service";
import { environment } from "../../environments/environment";
import { ConfirmationDialogComponent } from "../components/dialogs/confirmation-dialog/confirmation-dialog.component";
import { BsModalService } from "ngx-bootstrap/modal";
import { IOpenExternalUrlService } from "@noovolari/leapp-core/interfaces/i-open-external-url-service";
import { AppProviderService } from "./app-provider.service";
import { LoggedEntry, LogLevel } from "@noovolari/leapp-core/services/log-service";
import { AuthorizationDialogComponent } from "../components/dialogs/authorization-dialog/authorization-dialog.component";
import { assertExternalUrl } from "@noovolari/leapp-core/services/external-url";

export interface ConfirmDialogOptions {
  /** Cancel is a focused button, so Enter cancels. */
  defaultCancel?: boolean;
  /** Opens on top of the dialogs already shown instead of closing them. */
  keepOtherModals?: boolean;
}

@Injectable({
  providedIn: "root",
})
export class WindowService implements IOpenExternalUrlService {
  private currentWindow: any;
  private windowOs = "win32";

  constructor(private modalService: BsModalService, private electronService: AppNativeService, private appProviderService: AppProviderService) {}

  /**
   * Create a new browser window
   *
   * @param url - the url to point to launch the window with the protocol, it can also be a file://
   * @param show - boolean to make the window visible or not
   * @param title - the window title
   * @param x - position x
   * @param y - position y
   * @returns return a new browser window
   */
  newWindow(url: string, show: boolean, title?: string, x?: number, y?: number): any {
    const opts = {
      width: 514,
      height: 550,
      resizable: true,
      show,
      title,
      // Remote pages (IdP, SSO verification, checkout) run without Node, isolated and sandboxed.
      webPreferences: {
        devTools: !environment.production,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        partition: `persist:leapp-${btoa(url)}`,
      },
    };

    if (x && y) {
      Object.assign(opts, {
        x: x + 50,
        y: y + 50,
      });
    }

    if (this.currentWindow) {
      try {
        this.currentWindow.close();
      } catch (e) {}
      this.currentWindow = null;
    }
    this.currentWindow = new this.electronService.browserWindow(opts);
    if (this.electronService.os.platform() === this.windowOs) {
      this.electronService.menu.setApplicationMenu(null);
    }
    this.currentWindow.setMenuBarVisibility(false); // Hide Window Menu to make it compliant with MacOSX
    this.currentWindow.removeMenu(); // Remove Window Menu inside App, to make it compliant with Linux
    this.currentWindow.setMenu(null);
    return this.currentWindow;
  }

  getCurrentWindow(): any {
    return this.electronService.currentWindow;
  }

  /**
   * Confirmation dialog popup!
   *
   * @param message - the message to show
   * @param callback - the callback for the ok button to launch
   * @param confirmText
   * @param cancelText
   */
  // eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
  confirmDialog(message: string, callback: any, confirmText?: string, cancelText?: string, options: ConfirmDialogOptions = {}) {
    if (!options.keepOtherModals) {
      for (let i = 1; i <= this.modalService.getModalsCount(); i++) {
        this.modalService.hide(i);
      }
    }

    this.getCurrentWindow().show();
    return this.modalService.show(ConfirmationDialogComponent, {
      animated: false,
      class: "confirm-modal",
      initialState: { message, callback, confirmText, cancelText, defaultCancel: options.defaultCancel ?? false },
    });
  }

  /**
   * Authorization requested dialog popup
   */
  // eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
  authorizationDialog(authorizationCode: string) {
    for (let i = 1; i <= this.modalService.getModalsCount(); i++) {
      this.modalService.hide(i);
    }

    this.getCurrentWindow().show();
    return this.modalService.show(AuthorizationDialogComponent, {
      animated: false,
      class: "confirm-modal",
      initialState: { authorizationCode },
    });
  }

  /**
   * With this one you can open an url in an external browser
   *
   * @param url - url to open
   */
  openExternalUrl(url: string): void {
    assertExternalUrl(url, this);
    this.electronService.shell.openExternal(url);
  }

  blockDevToolInProductionMode(): void {
    this.getCurrentWindow().webContents.on("devtools-opened", () => {
      if (environment.production) {
        this.appProviderService.logService.log(new LoggedEntry("Closing Web tools in production mode", this, LogLevel.info));
        this.getCurrentWindow().webContents.closeDevTools();
      }
    });
  }
}
