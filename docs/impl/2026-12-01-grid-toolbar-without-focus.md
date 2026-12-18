# Grid toolbar without focus

Spec: docs/specs/2026-12-01-grid-toolbar-without-focus.md
Date: 2026-12-01
Status: implemented
Area: web frontend - activator/command system, toolstrip buttons, data grid, form view (shared by Community and Premium)

## What was done

- **Tab-scoped command resolution** (`packages/web/src/utility/createActivator.ts`). Every activator
  component is registered with its `tabid` and creation order. `runInTabScope(tabid, fn)` makes
  `getActiveComponent(name)` return the component of that tab. It prefers the last focused one when
  it is in the tab, otherwise the first created one, i.e. the main grid/form, not a reference/detail
  grid. Components without a tab (left panel widgets) resolve as before. Without a scope,
  `getActiveComponent` works exactly as before, so keyboard shortcuts, the command palette and
  context menus keep the focus-based behaviour. No command definition was changed.
- **State refresh.** Each activator component bumps `scopedCommandStateVersion` after an update
  (debounced to one bump per tick, only for visible tabs). Toolbar buttons re-evaluate their
  enabled state on it, on command invalidation and on activation changes.
- **Toolbar buttons** (`ToolStripCommandButton`, its split-button menus, `ToolStripDropDownButton`
  menus such as Export) take the `tabid` from context. They test and run the command in that tab's
  scope (`packages/web/src/commands/scopedCommands.ts`); group commands are resolved per tab too.
- **Focus hand-off.** After a toolbar command, focus moves into the grid/form the command used
  (`focus()` was added to `DataGridCore` and `FormView`). Focus is not moved when a modal opened,
  when the command moved focus itself, or when the command targeted only the tab component
  (e.g. Execute in a query tab, Save, auto refresh).
- Toolstrip visibility is unchanged (only the active panel shows its toolstrip), as decided.
- Premium (`dbgate-pro`) overrides none of the touched files, so the change reaches Premium through
  the normal sync. Premium-only tabs using `ToolStripCommandButton` get the same behaviour.

Checks run:
- `svelte-check`: no errors in touched files (198 errors overall, all already on master).
  Root `yarn ts` fails on master because `dbgate-web` has no `ts` script.
- `yarn build` of `dbgate-web`: passes.
- Manual run of the real app (API + built web, SQLite, Playwright):
  - After a tree click, Refresh / New row / Delete row(s) / Switch to form / Fetch all / Cell Data
    are shown. Master shows none of them.
  - New row and Revert all act on that grid.
  - Switch to form shows the form buttons (on master they stay hidden until the form is clicked).
  - Export > Export advanced is enabled without focus.
  - With two panels side by side (split of a database tab group), New row in a panel adds the row
    to that panel's grid, also when focus is in the tree.
  - Execute in a query tab leaves focus the same as master.
- A page error `g?.find is not a function` appears on master too, on a plain grid click; it is
  not caused by this change.
- Cypress suites were not run: no Docker daemon in this environment for the database containers.

## Follow-up changes

1. Implement it in dbgate-merged (Premium). The same three commits are applied in dbgate-merged on
   `claude/keen-gauss-utpycb`; the touched files are identical in both repositories. In
   dbgate-merged the web build passes and `svelte-check` has no errors in the touched files. The
   Premium app could not be started here (it needs `DBGATE_LICENSE`), so the Premium-only Split
   window button and the 11 Premium-only components that use toolbar buttons were not run.
   The behaviour was checked in the Community build (same code).

## How to test

**Automated coverage.** Cypress test `Toolbar buttons without grid focus` in
`e2e-tests/cypress/e2e/browse-data.cy.js`. Run `cd e2e-tests && yarn test:browse-data` (needs the
Docker containers from `e2e-tests/docker-compose.yaml`). On master its first assertion fails: the
grid buttons are not rendered before the grid is clicked. This was confirmed against a master
build with the same steps in Playwright.

**Setup.** `yarn start` (API on 3000, web on 5001), any connection with a table that has a primary
key. For the side-by-side case, Premium (Split window button), or in Community open tables from
two different databases and use the split icon in a tab group header.

**Steps.**
1. In the left tree click a connection, a database and then a table (single click). Do not click
   the grid.
2. Observe the toolstrip: Refresh, New row, Delete row(s), Switch to form, Export, Fetch all,
   View columns and Cell Data are shown, as when the grid has focus.
3. Click New row. A new row appears in the grid, Revert all appears, focus is in the grid (typing
   writes into the new row's cell).
4. Click Revert all. The row disappears.
5. Click Switch to form. The form shows; First / Previous / Next / Last and Refresh are shown and
   work; click Switch to table.
6. Open Export > Export advanced; the export dialog opens for this table.
7. Split the window so two tables are side by side. Click a cell in one grid, then click a table
   in the tree so focus is in the tree. Click New row in the toolstrip that is shown. The row is
   added to the grid in the same panel as that toolstrip, never to the other panel's grid.

**Also worth trying.**
- Table with a reference (detail) grid opened: focus the detail grid and click Delete row(s). It
  acts on the detail grid, as today. With focus outside the tab, it acts on the main grid.
- Keyboard shortcuts (e.g. Ctrl+R refresh, Ctrl+Shift+R auto refresh) still follow focus.
- Query tab: Execute keeps focus where it was. Result grid commands from its context menu behave
  as before.
- Mongo collection (incl. JSON view), view, archive/JSONL tabs: same toolbar behaviour.

## What is missing

Nothing - the spec is implemented in full. The split-panel scenario is not covered by Cypress,
because the Split window button is Premium-only and the community suite cannot reach it.

## Known problems

- Only the synchronous part of a command runs in the tab scope; a command that looks up the active
  component again after an `await` gets the focused one.
- Selection actions (Delete row(s), Clone) right after opening act on the default first-cell
  selection, as decided in the spec.
- The state bump runs after every update of an activator component in a visible tab (e.g. while
  scrolling a grid). It re-evaluates `testEnabled` for visible toolbar buttons only; the cost is
  small but not zero.
- The "main grid" is the first created grid of a tab. Tabs that create several equal grids (e.g.
  multiple query results) target the first one when none of them was focused.

## Recommended follow-ups

- Add a Premium E2E test for the split-window case (two tables side by side, New row in each panel).
- Consider the same tab scoping for the grid context menu opened by right-click in a non-focused
  panel.

## Changelog

- Data grid toolbar shows all grid buttons (Refresh, New row, Delete rows, Switch to form, ...)
  right after opening a table, without clicking into the grid first.
- Toolbar buttons always act on the grid of their own tab, also with tabs side by side.
- After using a toolbar button, the keyboard focus moves into its grid or form.
