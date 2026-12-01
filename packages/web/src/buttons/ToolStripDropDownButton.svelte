<script lang="ts">
  import FontIcon from '../icons/FontIcon.svelte';

  import { getContext } from 'svelte';
  import { currentDropDownMenu } from '../stores';
  import { scopeMenuToTab } from '../commands/scopedCommands';

  import ToolStripButton from './ToolStripButton.svelte';

  export let menu;
  export let title = undefined;
  export let label;
  export let icon;
  export let component = ToolStripButton;

  // command items in toolbar menus act on components of their own tab
  const tabid = getContext('tabid');

  function handleClick(e) {
    const rect = e.detail.target.getBoundingClientRect();
    const left = rect.left;
    const top = rect.top;
    // const top = rect.bottom;
    currentDropDownMenu.set({ left, bottom: window.innerHeight - top, items: scopeMenuToTab(menu, tabid) });
  }
</script>

<svelte:component this={component} {title} {icon} on:click={handleClick} {...$$restProps}>
  {label}
  <FontIcon icon="icon chevron-down" />
</svelte:component>
