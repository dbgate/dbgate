# Grid toolbar without focus

Status: draft
Date: 2026-12-01
Area: web frontend (datagrid, form view, toolstrip, command system); all deploy modes (web, Electron), Community and Premium

## Context of the change

Data tabs (table, view, query result, collection, archive/JSONL) show a toolstrip
(`ToolStripContainer`) with buttons. Most data-related buttons are global commands
registered in `packages/web/src/datagrid/DataGridCore.svelte` (and related grid/form
components): Refresh, New row, Delete row(s), Switch to form, Fetch all, Revert, Undo/Redo, ...
Their enabled state is computed by `testEnabled` from `getActiveComponent('DataGridCore')`
(`packages/web/src/utility/createActivator.ts`), i.e. from the grid that last received DOM
focus. `ToolStripCommandButton` renders them with `hideDisabled`, so disabled commands are
hidden.

When the user opens a table by clicking it in the left tree, the tab is shown but focus
stays in the tree. The grid is not activated, so the toolstrip shows only the buttons that
do not depend on the grid (Structure, SQL, Save, Export, View columns). After clicking into
the grid the full toolstrip appears (Refresh, New row, Delete row(s), Switch to form, Fetch
all, Cell data).

With two tab panels side by side (`MultiTabsContainer`), only the last activated tab shows
its toolstrip, and global commands act on the last focused grid, not necessarily on the grid
of the panel the button is in.

Nothing in this change is persisted.

## User request

After clicking on a table (in the tree) I want to have all buttons in the toolstrip as when
the grid has focus. It must not limit functionality that works today. If I put two data
grids side by side, a button must be bound to the data grid it is placed in, not to the one
that has focus. Would it be possible?

## Decisions

### Ako maju byt tlacidla v toolbare naviazane na grid, ked v nom nie je focus?
| Option | What it means |
|---|---|
| Toolbar vola svoj grid | Toolbar buttons get a direct reference to the grid of their own tab and run the command on it regardless of focus. Keyboard shortcuts and the command palette keep working by focus as today. |
| Aktivovat grid pri zobrazeni tabu | When a tab is shown, its grid is activated without moving DOM focus. Small change, but with two panels buttons still go to the last activated grid. |
| Kombinacia oboch | Activate on tab visible and also bind the toolbar directly to its grid. |

**Answer: Toolbar vola svoj grid** - the toolbar targets the grid of its own tab; focus-based
behaviour of shortcuts and palette stays unchanged.

### Pri dvoch paneloch vedla seba: ma byt toolbar viditelny v oboch naraz?
| Option | What it means |
|---|---|
| Ponechat ako dnes | Toolstrip only in the active panel; its buttons act on that panel's grid. |
| Toolbar v oboch paneloch | Every panel always shows its own toolstrip. |

**Answer: Ponechat ako dnes** - toolstrip visibility rules do not change.

### Ktorych tabov sa to ma tykat?
| Option | What it means |
|---|---|
| Vsetky taby s datagridom | Table, view, query data, collection, archive/JSONL tabs. |
| Len tabulky a view | Only TableDataTab and ViewDataTab. |

**Answer: Vsetky taby s datagridom.**

### Na ktory riadok ma posobit Delete row(s), ked v gride nie je focus?
| Option | What it means |
|---|---|
| Na existujuci vyber | As today: the button acts on the grid's current selection; right after opening that is row 1. The change is unsaved and can be reverted (Revert / Undo). |
| Skryt bez vyberu | Delete row(s) and other selection actions (Clone, Set NULL) appear only after the user selects something in the grid. |

**Answer: Na existujuci vyber.**

### Ma sa po kliknuti na tlacidlo v toolbare presunut focus do gridu?
| Option | What it means |
|---|---|
| Ano, do jeho gridu | After a toolbar click, focus moves into the grid of that panel, so following keyboard shortcuts target the same grid. |
| Nie | Focus stays where it was; shortcuts may target a different grid than the button. |

**Answer: Ano, do jeho gridu.**

### Ma rovnake pravidlo platit aj pre form view (Switch to form, First / Previous / Next / Last)?
| Option | What it means |
|---|---|
| Ano | Form view buttons are bound to the form of their own tab and are shown without focus. |
| Nie, len grid | Form view stays focus-dependent. |

**Answer: Ano.**

## High-level plan

1. **Scoped command execution.** Grid and form commands get a way to be evaluated
   (`testEnabled`) and executed (`onClick`) against an explicitly given grid/form instance
   instead of the globally active one. Without an explicit instance they behave exactly as
   today, so keyboard shortcuts, the command palette and context menus are unchanged.
2. **Toolstrip binding.** A data tab passes its own grid/form instance (the main one, not a
   reference/detail grid) to its toolstrip buttons. Toolstrip buttons compute enabled/visible
   state from that instance and run the command on it. Enabled state must refresh when the
   bound grid changes (load finished, selection, changes, view switch), not only on focus.
3. **Focus hand-off.** After a toolstrip command runs, focus moves into the bound grid/form,
   unless the command opened a modal or another tab.
4. **Roll-out to all grid tabs.** Table, view, query data, collection (incl. JSON view),
   archive/JSONL and other tabs whose toolstrip contains grid or form commands; form view
   commands included. Depends on 1 and 2.
5. **Tests.** E2E: open a table from the tree and see the full toolstrip without clicking
   the grid; two panels side by side, a toolstrip button acts on its own panel's grid.
   Existing `data-testid` selectors stay valid.

## Database and persistent storage

Nothing new is stored; no schema, file or browser-storage change.

## Architecture decisions

- **Explicit target instead of focus activation.** Activating the grid on tab visible would
  be smaller, but cannot guarantee that a button in one panel acts on that panel's grid.
  Binding the toolstrip to its own instance does, and leaves the focus-driven global command
  model untouched for shortcuts and palette (no regression risk there).
- **Same command definitions, optional target.** Commands are not duplicated per tab; the
  existing registered commands accept an optional target so toolbar, palette and keyboard
  share one implementation and analytics.
- **Toolstrip visibility unchanged.** Only the active panel shows its toolstrip, as today.

## Weaknesses and risks

- **Selection-based actions without focus** (Delete row(s), Clone, Set NULL) act on the
  default selection (first cell) right after opening. Accepted by the user; mitigated by
  changes being unsaved and revertible. Likelihood of accidental use: low-medium.
- **Stale enabled state.** Today enabled state is recomputed mostly on activation/focus. A
  bound toolstrip needs refresh on grid state changes; missing a trigger leaves a button
  wrongly hidden/shown. Mitigation: recompute from the bound instance reactively; cover by E2E.
- **Many call sites.** Commands read the active grid in many places (`getCurrentDataGrid()`
  and similar in grid cores, form view, collection JSON view); each must honour the target.
  Medium effort, risk of missing one - that one silently falls back to focus behaviour.
- **Nested grids** (reference / master-detail grid inside a table tab): the toolstrip binds
  to the main grid; a detail grid keeps focus-based behaviour. Open question whether this is
  what users expect.
- **Premium overrides**: files overridden in dbgate-pro that contain toolstrips or grid
  commands must get the same change.

## Out of scope

- Showing toolstrips in all panels at once.
- Changing keyboard shortcut, command palette or context menu targeting.
- Query editor tab (its toolstrip has no grid commands).
