import _ from 'lodash';
import { afterUpdate, getContext, onDestroy, onMount, setContext, tick } from 'svelte';
import { get_current_component } from 'svelte/internal';
import invalidateCommands from '../commands/invalidateCommands';
import { writable } from 'svelte/store';

const lastActiveDictionary = {};

interface LiveActivator {
  name: string;
  instance: any;
  order: number;
  tabid: any;
}

// all mounted activator components, in creation order (parents and earlier siblings first)
const liveActivators: LiveActivator[] = [];
let activatorOrderCounter = 0;

// tabid of the command scope currently being evaluated (see runInTabScope), or null
let currentTabScope = null;
// components resolved by getActiveComponent while running in the tab scope
let currentScopeResolved: any[] = null;

/**
 * Incremented after a tab component (grid, form, tab...) updates. Toolbar buttons bound to a tab re-evaluate
 * their enabled state on it, because they don't use the global (focus based) enabled state.
 */
export const scopedCommandStateVersion = writable(0);
let isScopedStateInvalidated = false;

export async function invalidateScopedCommandState() {
  if (isScopedStateInvalidated) return;
  isScopedStateInvalidated = true;
  await tick();
  isScopedStateInvalidated = false;
  scopedCommandStateVersion.update(x => x + 1);
}

export const isComponentActiveStore = writable((key: string, component) => false as boolean);

function isParent(parent, child) {
  while (child && child.activator) {
    if (parent == child) return true;
    child = child.activator.parentActivatorInstance;
  }
  return false;
}

export default function createActivator(
  name: string,
  activateOnTabVisible: boolean = false,
  friendActivators: string[] = []
) {
  const instance = get_current_component();
  const tabVisible: any = getContext('tabVisible');
  const tabid = getContext('tabid');
  const parentActivatorInstance = getContext('parentActivatorInstance') as any;
  setContext('parentActivatorInstance', instance);
  let tabVisibleValue;

  const liveActivator: LiveActivator = { name, instance, order: activatorOrderCounter++, tabid };
  liveActivators.push(liveActivator);
  afterUpdate(() => {
    if (tabid != null && tabVisibleValue) invalidateScopedCommandState();
  });
  onDestroy(() => {
    invalidateScopedCommandState();
    const index = liveActivators.indexOf(liveActivator);
    if (index >= 0) liveActivators.splice(index, 1);
  });

  onMount(() => {
    if (tabVisible) {
      const unsubscribeTabVisible = tabVisible.subscribe(value => {
        tabVisibleValue = value;
        if (activateOnTabVisible && tabVisibleValue) {
          activate();
        }
      });
      invalidateCommands();

      return () => {
        unsubscribeTabVisible();
      };
    }
  });

  const activate = () => {
    const toDelete = [];

    // console.log('ACTIVATE', instance);

    for (const key in lastActiveDictionary) {
      if (isParent(lastActiveDictionary[key], instance)) continue;
      if (isParent(instance, lastActiveDictionary[key])) continue;
      if (friendActivators.includes(key)) continue;

      toDelete.push(key);
    }

    // console.log('toDelete', toDelete);

    for (const del of toDelete) {
      delete lastActiveDictionary[del];
    }
    lastActiveDictionary[name] = instance;
    if (parentActivatorInstance) {
      parentActivatorInstance.activator.activate();
    }
    // console.log('Active components', lastActiveDictionary);

    isComponentActiveStore.set((key, component) => {
      return lastActiveDictionary[key] == component;
    });
  };

  const getTabVisible = () => tabVisibleValue;

  return {
    activate,
    tabid,
    getTabVisible,
    parentActivatorInstance,
  };
}

function isVisibleActivatorInstance(current) {
  if (!current) return false;
  if (!current.activator) return false;
  if (!current.activator.getTabVisible) return false;
  if (!current.activator.getTabVisible()) return false;
  return true;
}

function getGlobalActiveComponent(name) {
  const current = lastActiveDictionary[name];
  if (!isVisibleActivatorInstance(current)) return null;
  return current;
}

/**
 * Component of the given name belonging to the given tab.
 * Prefers the last activated (focused) one when it is in this tab, otherwise the first created one
 * (the main grid/form of the tab, not a reference/detail one).
 * Components not bound to any tab (no tabid) are resolved as without scope.
 */
export function getTabScopedComponent(tabid, name) {
  const candidates = liveActivators.filter(x => x.name == name && x.tabid == tabid);
  if (candidates.length == 0) {
    const global = getGlobalActiveComponent(name);
    if (global && global.activator.tabid == null) return global;
    return null;
  }
  const lastActive = lastActiveDictionary[name];
  const preferred = candidates.find(x => x.instance == lastActive) || _.minBy(candidates, x => x.order);
  if (!isVisibleActivatorInstance(preferred.instance)) return null;
  return preferred.instance;
}

/**
 * Runs callback so that getActiveComponent resolves components of the given tab
 * (used by toolbar buttons, which must act on the grid of their own tab, not on the focused one).
 * Valid only for the synchronous part of the callback.
 */
export function runInTabScope<T>(tabid, callback: () => T, resolved: any[] = null): T {
  const previousScope = currentTabScope;
  const previousResolved = currentScopeResolved;
  currentTabScope = tabid;
  currentScopeResolved = resolved;
  try {
    return callback();
  } finally {
    currentTabScope = previousScope;
    currentScopeResolved = previousResolved;
  }
}

function isRelated(a, b) {
  return isParent(a, b) || isParent(b, a);
}

/**
 * Component of the tab, which should receive focus after a toolbar command (exports focus function).
 * Only components related to those used by the command are considered; commands of the whole tab
 * (tab component itself or its toolstrip) don't move focus.
 */
export function getTabFocusTarget(tabid, resolvedByCommand: any[]) {
  const commandTargets = (resolvedByCommand || []).filter(
    x =>
      x?.activator?.parentActivatorInstance &&
      !liveActivators.find(y => y.instance == x && y.name == 'ToolStripContainer')
  );
  if (commandTargets.length == 0) return null;
  const candidates = liveActivators.filter(
    x =>
      x.tabid == tabid &&
      _.isFunction(x.instance?.focus) &&
      isVisibleActivatorInstance(x.instance) &&
      commandTargets.some(target => isRelated(target, x.instance))
  );
  if (candidates.length == 0) return null;
  const lastActive = candidates.find(x => lastActiveDictionary[x.name] == x.instance);
  return (lastActive || _.minBy(candidates, x => x.order)).instance;
}

export function getActiveComponent(name) {
  if (currentTabScope != null) {
    const res = getTabScopedComponent(currentTabScope, name);
    if (res && currentScopeResolved) currentScopeResolved.push(res);
    return res;
  }
  return getGlobalActiveComponent(name);
}
