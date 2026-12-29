import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, Input, OnInit, ViewChild } from "@angular/core";
import { BsModalRef } from "ngx-bootstrap/modal";
import { constants } from "@noovolari/leapp-core/models/constants";

@Component({
  selector: "app-confirmation-dialog",
  templateUrl: "./confirmation-dialog.component.html",
  styleUrls: ["./confirmation-dialog.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class ConfirmationDialogComponent implements OnInit, AfterViewInit {
  @Input()
  message: string;
  @Input()
  callback: any;

  @Input()
  confirmText: string;

  @Input()
  cancelText: string;

  /** Cancel is a focused button, so Enter cancels (the plugin install confirmation). */
  @Input()
  defaultCancel: boolean;

  @ViewChild("cancelButton")
  cancelButton: ElementRef<HTMLButtonElement>;

  /* Just a restyled modal to show a confirmation for delete actions */
  constructor(private bsModalRef: BsModalRef) {}

  ngOnInit(): void {}

  ngAfterViewInit(): void {
    // after ngx-bootstrap has focused its modal container
    setTimeout(() => this.cancelButton?.nativeElement.focus());
  }

  /**
   * Launch a callback on yes (which is the actual action), then close
   */
  confirm(): void {
    if (this.callback) {
      this.bsModalRef.hide();
      this.callback(constants.confirmed);
    }
  }

  close(): void {
    if (this.callback) {
      this.bsModalRef.hide();
      this.callback(constants.confirmClosed);
    }
  }
}
