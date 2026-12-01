<script context="module">
  function getCommandTitle(command) {
    let res = _tval(command.text);
    if (command.keyText || command.keyTextFromGroup) {
      res += ` (${formatKeyText(command.keyText || command.keyTextFromGroup)})`;
    }
    return res;
  }
</script>

<script lang="ts">
  import { commandsCustomized } from '../stores';
  import { formatKeyText } from '../utility/common';
  import ToolStripButton from './ToolStripButton.svelte';
  import _ from 'lodash';
  import { _tval } from '../translations';
  import { getContext } from 'svelte';
  import {
    isCommandEnabledInTab,
    runCommandInTab,
    scopeMenuToTab,
    scopedCommandStateVersion,
  } from '../commands/scopedCommands';
  import { isComponentActiveStore } from '../utility/createActivator';

  export let command;
  export let component = ToolStripButton;
  export let hideDisabled = false;
  export let buttonLabel = null;
  export let iconAfter = null;
  export let menu = undefined;

  // toolbar buttons act on components of their own tab, regardless of which component has focus
  const tabid = getContext('tabid');

  $: cmd = Object.values($commandsCustomized).find((x: any) => x.id == command) as any;
  function testEnabled(cmd, _stateVersion, _isComponentActive) {
    return tabid != null ? isCommandEnabledInTab(cmd, tabid) : cmd?.enabled;
  }

  // re-evaluated when commands, state of tab components or active component change
  $: enabled = testEnabled(cmd, $scopedCommandStateVersion, $isComponentActiveStore);
  // evaluated lazily, when the drop-down menu is opened
  $: scopedMenu = menu && tabid != null ? () => scopeMenuToTab(menu, tabid) : menu;
</script>

{#if cmd && (!hideDisabled || enabled)}
  <svelte:component
    this={component}
    title={getCommandTitle(cmd)}
    icon={cmd.icon}
    on:click={e => runCommandInTab(cmd, tabid, 'toolbar', e)}
    disabled={!enabled}
    {iconAfter}
    {...menu !== undefined ? { menu: scopedMenu } : {}}
    {...$$restProps}
  >
    {(_tval(buttonLabel) || _tval(cmd?.toolbarName) || _tval(cmd?.name))}
  </svelte:component>
{/if}
