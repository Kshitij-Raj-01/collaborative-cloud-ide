/** Open a workbench tool in the dock while leaving the editor interactive. */
export function openSidePanel(panel: HTMLDialogElement | null) {
  if (!panel) return;
  document.querySelectorAll<HTMLDialogElement>('.workbench-dock[open]').forEach(current => {
    if (current !== panel) current.close();
  });
  if (!panel.open) panel.show();
}

export function toggleSidePanel(panel: HTMLDialogElement | null) {
  if (panel?.open) panel.close();
  else openSidePanel(panel);
}
import type { KeyboardEvent } from 'react';


export function sidePanelKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
    event.preventDefault();
    event.currentTarget.close();
  }
}
