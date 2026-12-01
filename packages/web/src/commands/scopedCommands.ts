import _ from 'lodash';
import { tick } from 'svelte';
import { getCommands, getOpenedModals } from '../stores';
import { getTabFocusTarget, runInTabScope } from '../utility/createActivator';
import { runWithCommandSource } from './commandSource';
import type { GlobalCommand } from './registerCommand';
import { _tval } from '../translations';

export { scopedCommandStateVersion } from '../utility/createActivator';

function findGroupSource(command: GlobalCommand, tabid) {
  const values = Object.values(getCommands()) as GlobalCommand[];
  return values.find(
    x => x.group == command.group && !x.isGroupCommand && runInTabScope(tabid, () => testCommandEnabledCore(x))
  );
}

function testCommandEnabledCore(command: GlobalCommand) {
  if (!command) return false;
  if (!command.testEnabled) return true;
  return !!command.testEnabled();
}

/** Whether command is enabled for the given tab (or globally, when tabid is null) */
export function isCommandEnabledInTab(command: GlobalCommand, tabid): boolean {
  if (!command) return false;
  if (tabid == null) return !!command.enabled;
  if (command.isGroupCommand) return !!findGroupSource(command, tabid);
  try {
    return runInTabScope(tabid, () => testCommandEnabledCore(command));
  } catch (err) {
    console.error('Error testing command enabled', command.id, err);
    return false;
  }
}

/**
 * Runs the command against components of the given tab, then moves focus to the tab's grid/form,
 * unless the command moved the focus itself or opened a modal.
 */
export function runCommandInTab(command: GlobalCommand, tabid, source: string, ...args) {
  if (!command) return;
  if (tabid == null) {
    return runWithCommandSource(source, () => command.onClick?.(...args));
  }
  const real = command.isGroupCommand ? findGroupSource(command, tabid) : command;
  if (!real) return;
  if (!isCommandEnabledInTab(real, tabid)) return;
  if (!real.onClick) return;

  const activeElementBefore = document.activeElement;
  const resolved = [];
  const result = runInTabScope(tabid, () => runWithCommandSource(source, () => real.onClick(...args)), resolved);
  focusTabAfterCommand(tabid, activeElementBefore, resolved);
  return result;
}

async function focusTabAfterCommand(tabid, activeElementBefore, resolved) {
  await tick();
  // command opened a dialog or moved focus itself (e.g. started cell editing)
  if (getOpenedModals().length > 0) return;
  if (document.activeElement != activeElementBefore) return;
  const target = getTabFocusTarget(tabid, resolved);
  target?.focus();
}

/** Maps toolbar drop-down menu so that command items are bound to the tab */
export function scopeMenuToTab(menu, tabid) {
  if (tabid == null || !menu) return menu;
  if (_.isFunction(menu)) return (...args) => scopeMenuToTab(menu(...args), tabid);
  if (_.isArray(menu)) return menu.map(x => scopeMenuToTab(x, tabid));
  if (!_.isPlainObject(menu)) return menu;
  if (menu.command) {
    const command = getCommands()[menu.command] as GlobalCommand;
    if (!command || command.getSubCommands) return menu;
    const { command: _command, ...rest } = menu;
    return {
      ...rest,
      text: _tval(menu.text || command.menuName || command.toolbarName || command.name),
      keyText: command.keyText || command.keyTextFromGroup || command.disableHandleKeyText,
      disabled: !isCommandEnabledInTab(command, tabid),
      onClick: () => runCommandInTab(command, tabid, 'menu'),
    };
  }
  if (menu.submenu) return { ...menu, submenu: scopeMenuToTab(menu.submenu, tabid) };
  return menu;
}
