<script lang="ts" context="module">
  import { getActiveComponent } from '../utility/createActivator';
  import { isProApp } from '../utility/proTools';
  import { registerFileCommands } from '../commands/stdCommands';
  import hasPermission from '../utility/hasPermission';
  import registerCommand from '../commands/registerCommand';
  import { copyTextToClipboard } from '../utility/clipboard';
  import yaml from 'js-yaml';
  import { __t, _t } from '../translations';

  const getCurrentEditor = () => getActiveComponent('QueryTab');

  registerCommand({
    id: 'query.formatCode',
    category: __t('command.query', { defaultMessage: 'Query' }),
    name: __t('command.query.formatCode', { defaultMessage: 'Format code' }),
    keyText: 'Shift+Alt+F',
    testEnabled: () => getCurrentEditor()?.isSqlEditor(),
    onClick: () => getCurrentEditor().formatCode(),
  });
  registerCommand({
    id: 'query.switchAiAssistant',
    category: __t('command.query', { defaultMessage: 'Query' }),
    name: __t('command.query.AiAssistant', { defaultMessage: 'AI Assistant' }),
    keyText: 'Shift+Alt+A',
    icon: 'icon ai',
    testEnabled: () => isProApp() && !isAiDisabled(),
    onClick: () => getCurrentEditor().toggleAiAssistant(),
  });
  registerCommand({
    id: 'query.insertSqlJoin',
    category: __t('command.query', { defaultMessage: 'Query' }),
    name: __t('command.query.insertSqlJoin', { defaultMessage: 'Insert SQL Join' }),
    keyText: 'CtrlOrCommand+J',
    testEnabled: () => getCurrentEditor()?.isSqlEditor(),
    onClick: () => getCurrentEditor().insertSqlJoin(),
  });
  registerCommand({
    id: 'query.toggleVisibleResultTabs',
    category: __t('command.query', { defaultMessage: 'Query' }),
    name: __t('command.query.toggleVisibleResultTabs', { defaultMessage: 'Toggle visible result tabs' }),
    keyText: 'CtrlOrCommand+Shift+R',
    testEnabled: () => !!getCurrentEditor(),
    onClick: () => getCurrentEditor().toggleVisibleResultTabs(),
  });
  registerCommand({
    id: 'query.saveResult',
    category: __t('command.query', { defaultMessage: 'Query' }),
    name: __t('command.query.saveResult', { defaultMessage: 'Save result changes' }),
    icon: 'icon save',
    testEnabled: () => getCurrentEditor()?.canSaveQueryResult(),
    onClick: () => getCurrentEditor().saveQueryResult(),
  });
  registerFileCommands({
    idPrefix: 'query',
    category: __t('command.query', { defaultMessage: 'Query' }),
    getCurrentEditor,
    folder: 'sql',
    format: 'text',
    fileExtension: 'sql',

    execute: true,
    executeUsageAnalytics: false,
    toggleComment: true,
    findReplace: true,
    executeAdditionalCondition: () => getCurrentEditor()?.hasConnection() && hasPermission('dbops/query'),
    copyPaste: true,
    defaultTeamFolder: true,
  });
  registerCommand({
    id: 'query.executeCurrent',
    usageAnalytics: false,
    category: __t('command.query', { defaultMessage: 'Query' }),
    name: __t('command.query.executeCurrent', { defaultMessage: 'Execute current' }),
    keyText: 'CtrlOrCommand+Shift+Enter',
    testEnabled: () =>
      getCurrentEditor() != null && !getCurrentEditor()?.isBusy() && getCurrentEditor()?.hasConnection(),
    onClick: () => getCurrentEditor().executeCurrent(),
  });
  registerCommand({
    id: 'query.toggleAutoExecute',
    category: __t('command.query', { defaultMessage: 'Query' }),
    name: __t('command.query.toggleAutoExecute', { defaultMessage: 'Toggle auto execute' }),
    testEnabled: () => getCurrentEditor() != null,
    onClick: () => getCurrentEditor().toggleAutoExecute(),
  });
  registerCommand({
    id: 'query.toggleFixedConnection',
    category: __t('command.query', { defaultMessage: 'Query' }),
    name: __t('command.query.toggleFixedConnection', { defaultMessage: 'Toggle fixed connection' }),
    testEnabled: () => getCurrentEditor() != null,
    onClick: () => getCurrentEditor().toggleFixedConnection(),
  });
  registerCommand({
    id: 'query.beginTransaction',
    category: __t('command.query', { defaultMessage: 'Query' }),
    name: __t('command.query.beginTransaction', { defaultMessage: 'Begin transaction' }),
    icon: 'icon transaction',
    testEnabled: () => getCurrentEditor()?.beginTransactionEnabled(),
    onClick: () => getCurrentEditor().beginTransaction(),
  });
  registerCommand({
    id: 'query.autocommitOffSwitch',
    category: __t('command.query', { defaultMessage: 'Query' }),
    name: __t('command.query.autocommitOffSwitch', { defaultMessage: 'Auto commit: OFF' }),
    icon: 'icon autocommit-off',
    testEnabled: () => getCurrentEditor()?.autocommitOffSwitchEnabled(),
    onClick: () => getCurrentEditor().autocommitOffSwitch(),
  });
  registerCommand({
    id: 'query.autocommitOnSwitch',
    category: __t('command.query', { defaultMessage: 'Query' }),
    name: __t('command.query.autocommitOnSwitch', { defaultMessage: 'Auto commit: ON' }),
    icon: 'icon autocommit-on',
    testEnabled: () => getCurrentEditor()?.autocommitOnSwitchEnabled(),
    onClick: () => getCurrentEditor().autocommitOnSwitch(),
  });
  registerCommand({
    id: 'query.commitTransaction',
    category: __t('command.query', { defaultMessage: 'Query' }),
    name: __t('command.query.commitTransaction', { defaultMessage: 'Commit transaction' }),
    toolbarName: __t('command.query.commitTransactionToolbar', { defaultMessage: 'Commit' }),
    icon: 'icon commit',
    testEnabled: () => getCurrentEditor()?.endTransactionEnabled(),
    onClick: () => getCurrentEditor().commitTransaction(),
  });
  registerCommand({
    id: 'query.rollbackTransaction',
    category: __t('command.query', { defaultMessage: 'Query' }),
    name: __t('command.query.rollbackTransaction', { defaultMessage: 'Rollback transaction' }),
    toolbarName: __t('command.query.rollbackTransactionToolbar', { defaultMessage: 'Rollback' }),
    icon: 'icon rollback',
    testEnabled: () => getCurrentEditor()?.endTransactionEnabled(),
    onClick: () => getCurrentEditor().rollbackTransaction(),
  });

  export const allowSwitchDatabase = props => true;
</script>

<script lang="ts">
  import { appLocalStorage } from '../utility/appStorage';
  import { trackUsage } from '../utility/usageAnalytics';
  import { getContext, onDestroy, onMount, setContext, tick } from 'svelte';
  import sqlFormatter from 'sql-formatter';
  import { writable, get } from 'svelte/store';

  import VerticalSplitter from '../elements/VerticalSplitter.svelte';
  import SqlEditor from '../query/SqlEditor.svelte';
  import useEditorData from '../query/useEditorData';
  import { currentEditorWrapEnabled, extensions } from '../stores';
  import applyScriptTemplate from '../utility/applyScriptTemplate';
  import { changeTab, markTabUnsaved, sleep } from '../utility/common';
  import { getDatabaseInfo, useConnectionInfo, useDatabaseInfo, useSettings } from '../utility/metadataLoaders';
  import SocketMessageView from '../query/SocketMessageView.svelte';
  import useEffect from '../utility/useEffect';
  import ResultTabs from '../query/ResultTabs.svelte';
  import invalidateCommands from '../commands/invalidateCommands';
  import { showModal } from '../modals/modalTools';
  import InsertJoinModal from '../modals/InsertJoinModal.svelte';
  import useTimerLabel from '../utility/useTimerLabel';
  import createActivator from '../utility/createActivator';
  import { findEngineDriver, getSqlFrontMatter, safeJsonParse, setSqlFrontMatter } from 'dbgate-tools';
  import AceEditor from '../query/AceEditor.svelte';
  import StatusBarTabItem from '../widgets/StatusBarTabItem.svelte';
  import { showSnackbarError, showSnackbarSuccess } from '../utility/snackbar';
  import { apiCall, apiOff, apiOn } from '../utility/api';
  import { pingSession } from '../utility/sessionPinger';
  import ToolStripCommandButton from '../buttons/ToolStripCommandButton.svelte';
  import ToolStripContainer from '../buttons/ToolStripContainer.svelte';
  import ToolStripExportButton, { createQuickExportHandlerRef } from '../buttons/ToolStripExportButton.svelte';
  import ToolStripSaveButton from '../buttons/ToolStripSaveButton.svelte';
  import ToolStripCommandSplitButton from '../buttons/ToolStripCommandSplitButton.svelte';
  import { getClipboardText } from '../utility/clipboard';
  import ToolStripDropDownButton from '../buttons/ToolStripDropDownButton.svelte';
  import { extractQueryParameters, replaceQueryParameters } from 'dbgate-query-splitter';
  import QueryParametersModal from '../modals/QueryParametersModal.svelte';
  import ConfirmSqlModal from '../modals/ConfirmSqlModal.svelte';
  import HorizontalSplitter from '../elements/HorizontalSplitter.svelte';
  import { v1 as uuidv1 } from 'uuid';
  import ToolStripButton from '../buttons/ToolStripButton.svelte';
  import { getIntSettingsValue, isAiDisabled } from '../settings/settingsTools';
  import RowsLimitModal from '../modals/RowsLimitModal.svelte';
  import _ from 'lodash';
  import FontIcon from '../icons/FontIcon.svelte';
  import QueryAiAssistant from '../ai/QueryAiAssistant.svelte';
  import { getCurrentSettings } from '../stores';
  import { Messages } from 'openai/resources/chat/completions';
  import WidgetColumnBar from '../widgets/WidgetColumnBar.svelte';
  import WidgetsInnerContainer from '../widgets/WidgetsInnerContainer.svelte';
  import WidgetColumnBarItem from '../widgets/WidgetColumnBarItem.svelte';

  export let tabid;
  export let conid;
  export let database;
  export let initialArgs;
  export let hideEditor;

  export const activator = createActivator('QueryTab', false);

  const collapsedLeftColumnStore = writable(getCurrentSettings()['sqlEditor.hideColumnsPanel'] ?? false);
  setContext('collapsedLeftColumnStore', collapsedLeftColumnStore);

  const QUERY_PARAMETER_STYLES = [
    {
      value: '',
      text: _t('query.noParameters', { defaultMessage: '(no parameters)' }),
    },
    {
      value: '?',
      text: _t('query.positional', { defaultMessage: '? (positional)' }),
    },
    {
      value: '@',
      text: '@' + _t('query.variable', { defaultMessage: 'variable' }),
    },
    {
      value: ':',
      text: ':' + _t('query.variable', { defaultMessage: 'variable' }),
    },
    {
      value: '$',
      text: '$' + _t('query.variable', { defaultMessage: 'variable' }),
    },
    {
      value: '#',
      text: '#' + _t('query.variable', { defaultMessage: 'variable' }),
    },
  ];

  const tabFocused: any = getContext('tabFocused');
  const timerLabel = useTimerLabel();

  let busy = false;
  let executeNumber = 0;
  let executeStartLine = 0;
  let visibleResultTabs = false;
  let sessionId = null;
  let resultCount;
  let errorMessages;
  let domEditor;
  let domToolStrip;
  let intervalId;
  let isInTransaction = false;
  let isAutocommit = false;
  const isolationLevelStore = writable<{ level: string | null }>({ level: null });
  let splitterInitialValue = undefined;
  let autoDetectCharts = false;
  let domResultTabs;

  const queryRowsLimitLocalStorageKey = `tabdata_limitRows_${tabid}`;
  function getInitialRowsLimit() {
    const storageValue = appLocalStorage.getItem(queryRowsLimitLocalStorageKey);
    if (storageValue == 'nolimit') {
      return null;
    }
    if (storageValue) {
      return parseInt(storageValue) ?? null;
    }
    return getIntSettingsValue('sqlEditor.limitRows', null, 1);
  }

  const settingsValue = useSettings();
  const dbinfo = useDatabaseInfo({ conid, database });

  let queryRowsLimit = getInitialRowsLimit();
  $: appLocalStorage.setItem(queryRowsLimitLocalStorageKey, queryRowsLimit ? queryRowsLimit.toString() : 'nolimit');

  let isAiAssistantVisible = isProApp() && appLocalStorage.getItem(`tabdata_isAiAssistantVisible_${tabid}`) == 'true';

  // chart opened from the query is displayed over the whole tab ('tab') or below the query ('bottom')
  let chartFullView = false;
  let chartDisplayMode = appLocalStorage.getItem('chartDisplayMode') == 'bottom' ? 'bottom' : 'tab';

  function setChartDisplayMode(mode: 'tab' | 'bottom') {
    chartDisplayMode = mode;
    appLocalStorage.setItem('chartDisplayMode', mode);
  }

  // full view displays the chart from result tabs - when result tabs are hidden, the query editor must be visible
  $: if (!visibleResultTabs && chartFullView) chartFullView = false;

  function setChartFullView(value: boolean) {
    chartFullView = value;
    if (value) setChartDisplayMode('tab');
  }

  async function openChart() {
    const opened = await domResultTabs?.openCurrentChart();
    if (opened && chartDisplayMode == 'tab') chartFullView = true;
  }

  function backToQuery() {
    chartFullView = false;
    domResultTabs?.showResultOfCurrentChart();
  }

  function showChartBelowQuery() {
    chartFullView = false;
    setChartDisplayMode('bottom');
  }
  let domAiAssistant;

  $: if ($settingsValue?.['storage.disableAiFeatures']) {
    isAiAssistantVisible = false;
  }

  onMount(() => {
    intervalId = setInterval(async () => {
      if (!driver?.singleConnectionOnly && sessionId) {
        const pingedSessionId = sessionId;
        if (!(await pingSession(pingedSessionId)) && sessionId == pingedSessionId) {
          handleSessionClosed();
        }
      }
    }, 15 * 1000);
  });

  onDestroy(() => {
    clearInterval(intervalId);
  });

  $: connection = useConnectionInfo({ conid });
  $: driver = findEngineDriver($connection, $extensions);
  $: enableWrap = $currentEditorWrapEnabled || false;

  $: effect = useEffect(() => {
    return onSession(sessionId);
  });
  function onSession(sid) {
    if (sid) {
      apiOn(`session-done-${sid}`, handleSessionDone);
      apiOn(`session-closed-${sid}`, handleSessionClosed);
      apiOn(`session-changedb-${sid}`, handleChangedDatabase);
      return () => {
        apiOff(`session-done-${sid}`, handleSessionDone);
        apiOff(`session-closed-${sid}`, handleSessionClosed);
        apiOff(`session-changedb-${sid}`, handleChangedDatabase);
      };
    }
    return () => {};
  }
  $: $effect;

  $: {
    changeTab(tabid, tab => ({ ...tab, busy }));
  }

  $: {
    busy;
    sessionId;
    isInTransaction;
    isAutocommit;
    $isolationLevelStore;
    invalidateCommands();
  }

  $: if ($tabFocused && domEditor) {
    domEditor?.getEditor()?.focus();
  }

  export function isSqlEditor() {
    return driver?.databaseEngineTypes?.includes('sql');
  }

  export function canKill() {
    return !!sessionId;
  }

  export function isBusy() {
    return busy;
  }

  export function getTabId() {
    return tabid;
  }

  export function hasConnection() {
    return !!conid && (!$connection?.isReadOnly || driver?.readOnlySessions);
  }

  export function toggleVisibleResultTabs() {
    visibleResultTabs = !visibleResultTabs;
  }

  export function canSaveQueryResult() {
    return domResultTabs?.canSaveQueryResult?.();
  }

  export async function saveQueryResult() {
    const saveInfo = domResultTabs?.getQueryResultSaveInfo?.();
    if (!saveInfo) return;
    showModal(ConfirmSqlModal, {
      sql: saveInfo.sql,
      engine: saveInfo.engine,
      runAgainCheckbox: true,
      onConfirm: (confirmedSql, values) => handleConfirmQueryResultSave(saveInfo, confirmedSql, values),
    });
  }

  async function handleConfirmQueryResultSave(saveInfo, confirmedSql, values = null) {
    const res = await domResultTabs?.saveQueryResult?.(saveInfo, confirmedSql);
    if (res?.errorMessage) {
      showSnackbarError(res.errorMessage);
      return;
    }
    showSnackbarSuccess(_t('query.resultChangesSaved', { defaultMessage: 'Result changes saved' }));
    if (values?.runAgainAfterSave) {
      await execute();
    }
  }

  export function toggleAiAssistant() {
    isAiAssistantVisible = !isAiAssistantVisible;
  }

  function getParameterSplitterOptions() {
    if (!queryParameterStyle) {
      return null;
    }

    if (!driver) {
      return null;
    }

    return {
      ...driver.getQuerySplitterOptions('editor'),
      queryParameterStyle,
      allowDollarDollarString: false,
      splitByEmptyLine: !$settingsValue?.['sqlEditor.disableSplitByEmptyLine'],
    };
  }

  /** source says what was executed: all, selection, current, fragment or auto. */
  async function executeCore(sql, startLine = 0, source = 'all') {
    if (busy) return;

    const parameters = extractQueryParameters(sql, getParameterSplitterOptions());

    if (parameters.length > 0) {
      const defaultValues = {
        ...parameters.reduce((acc, x) => ({ ...acc, [x]: '' }), {}),
        ...safeJsonParse(appLocalStorage.getItem(`tabdata_queryParams_${tabid}`)),
      };

      showModal(QueryParametersModal, {
        parameterNames: parameters,
        parameterValues: defaultValues,
        onExecute: values => {
          appLocalStorage.setItem(`tabdata_queryParams_${tabid}`, JSON.stringify(values));
          const newSql = replaceQueryParameters(sql, values, getParameterSplitterOptions());
          executeCoreWithParams(newSql, startLine, source);
        },
      });
    } else {
      executeCoreWithParams(sql, startLine, source);
    }
  }

  async function executeCoreWithParams(sql, startLine = 0, source = 'all') {
    if (!sql || !sql.trim()) {
      showSnackbarError('Skipped executing empty query');
      return;
    }

    trackUsage({ feature: 'query', action: 'execute', tab: 'query', engine: driver?.engine, param: source });
    executeStartLine = startLine;
    executeNumber++;
    visibleResultTabs = true;
    const frontMatter = getSqlFrontMatter($editorValue, yaml);

    busy = true;
    timerLabel.start();

    if (driver?.singleConnectionOnly) {
      sessionId = uuidv1();
      await tick();
      await apiCall('database-connections/execute-session-query', {
        sesid: sessionId,
        conid,
        database,
        sql,
      });
    } else {
      let sesid = sessionId;
      if (!sesid) {
        const resp = await apiCall('sessions/create', {
          conid,
          database,
        });
        sesid = resp.sesid;
        sessionId = sesid;
        if ($isolationLevelStore.level) {
          await apiCall('sessions/set-isolation-level', { sesid, level: $isolationLevelStore.level });
        }
      }
      if (driver?.implicitTransactions) {
        isInTransaction = true;
      }
      await apiCall('sessions/execute-query', {
        sesid,
        sql,
        autoCommit: driver?.implicitTransactions && isAutocommit,
        limitRows: queryRowsLimit ? queryRowsLimit : undefined,
        frontMatter,
        autoDetectCharts,
      });
    }
    await apiCall('query-history/write', {
      data: {
        sql,
        conid,
        database,
        date: new Date().getTime(),
      },
    });
  }

  async function executeControlCommand(command) {
    busy = true;
    timerLabel.start();
    visibleResultTabs = true;

    let sesid = sessionId;
    if (!sesid) {
      const resp = await apiCall('sessions/create', {
        conid,
        database,
      });
      sesid = resp.sesid;
      sessionId = sesid;
    }
    await apiCall('sessions/execute-control-command', {
      sesid,
      command,
    });
  }

  export async function executeCurrent() {
    const cmd = domEditor.getCurrentCommandText();
    await executeCore(cmd.text, cmd.line, 'current');
  }

  export async function execute() {
    const selectedText = domEditor.getEditor().getSelectedText();
    const startLine = domEditor.getEditor().getSelectionRange().start.row;
    await executeCore(selectedText || $editorValue, selectedText ? startLine : 0, selectedText ? 'selection' : 'all');
  }

  export async function kill() {
    await apiCall('sessions/kill', {
      sesid: sessionId,
    });
    sessionId = null;
    isInTransaction = false;
    busy = false;
    timerLabel.stop();
  }

  // export function getStatus() {
  //   return status;
  // }

  export function getData() {
    return $editorState.value || '';
  }

  export function toggleComment() {
    domEditor.getEditor().execCommand('togglecomment');
  }

  export function copy() {
    const selectedText = domEditor.getEditor().getSelectedText();
    copyTextToClipboard(selectedText);
  }

  export function paste() {
    getClipboardText().then(text => {
      domEditor.getEditor().execCommand('paste', text);
    });
  }

  export function find() {
    domEditor.getEditor().execCommand('find');
  }

  export function replace() {
    domEditor.getEditor().execCommand('replace');
  }

  export function formatCode() {
    const editor = domEditor.getEditor();
    editor.setValue(sqlFormatter.format(editor.getValue()));
    editor.clearSelection();
  }

  export async function insertSqlJoin() {
    const dbinfo = await getDatabaseInfo({ conid, database });
    showModal(InsertJoinModal, {
      sql: getData(),
      engine: $connection && $connection.engine,
      dbinfo,
      onInsert: text => {
        const editor = domEditor.getEditor();
        editor.session.insert(editor.getCursorPosition(), text);
        domEditor?.getEditor()?.focus();
      },
    });
  }

  export function beginTransaction() {
    isInTransaction = true;
    executeControlCommand('beginTransaction');
  }

  export function beginTransactionEnabled() {
    return driver?.supportsTransactions && !driver?.implicitTransactions && !isInTransaction && !busy;
  }

  export function autocommitOffSwitchEnabled() {
    return driver?.supportsTransactions && driver?.implicitTransactions && !isInTransaction && !busy && !isAutocommit;
  }

  export function autocommitOnSwitchEnabled() {
    return driver?.supportsTransactions && driver?.implicitTransactions && !isInTransaction && !busy && isAutocommit;
  }

  export function endTransactionEnabled() {
    return !!sessionId && driver?.supportsTransactions && isInTransaction && !busy && !isAutocommit;
  }

  export function autocommitOffSwitch() {
    isAutocommit = true;
  }

  export function autocommitOnSwitch() {
    isAutocommit = false;
  }

  export function commitTransaction() {
    isInTransaction = false;
    executeControlCommand('commitTransaction');
  }

  export function rollbackTransaction() {
    isInTransaction = false;
    executeControlCommand('rollbackTransaction');
  }

  const handleMesageClick = message => {
    // console.log('EDITOR', editorRef.current.editor);
    if (domEditor.getEditor()) {
      domEditor.getEditor().gotoLine(message.line);
    }
  };

  const handleSessionDone = () => {
    busy = false;
    if (isAutocommit) {
      isInTransaction = false;
    }
    timerLabel.stop();
  };

  const handleSessionClosed = () => {
    sessionId = null;
    isInTransaction = false;
    handleSessionDone();
  };

  const handleChangedDatabase = async props => {
    changeTab(tabid, tab => ({
      ...tab,
      props: {
        ...tab.props,
        conid,
        database: props.database,
      },
    }));
  };

  const { editorState, editorValue, setEditorData } = useEditorData({
    tabid,
    loadFromArgs:
      initialArgs && initialArgs.scriptTemplate
        ? () => applyScriptTemplate(initialArgs.scriptTemplate, $extensions, $$props)
        : null,

    onInitialData: value => {
      const frontMatter = getSqlFrontMatter(value, yaml);
      if (frontMatter?.autoExecute && hasConnection() && !isBusy()) {
        executeCore(value, 0, 'auto');
      }
      if (frontMatter?.splitterInitialValue) {
        splitterInitialValue = frontMatter.splitterInitialValue;
      }
    },
  });

  function handleChangeErrors(errors) {
    errorMessages = errors;
  }

  async function handleExplainError(errorObject) {
    if (!isProApp() || isAiDisabled()) return;
    isAiAssistantVisible = true;
    await tick();
    domAiAssistant?.explainError({
      userQuery: $editorValue,
      errorObject,
    });
  }

  function handleSetFrontMatterField(field, value) {
    const text = $editorValue;
    setEditorData(
      setSqlFrontMatter(
        text,
        {
          ...getSqlFrontMatter(text, yaml),
          [field]: value,
        },
        yaml
      )
    );
  }

  export function toggleAutoExecute() {
    const frontMatter = getSqlFrontMatter($editorValue, yaml);
    setEditorData(
      setSqlFrontMatter(
        $editorValue,
        { ...frontMatter, autoExecute: frontMatter?.autoExecute ? undefined : true },
        yaml
      )
    );
  }

  export function toggleFixedConnection() {
    const frontMatter = getSqlFrontMatter($editorValue, yaml);
    setEditorData(
      setSqlFrontMatter(
        $editorValue,
        frontMatter?.connectionId && frontMatter?.connectionId == conid && frontMatter?.databaseName == database
          ? { ...frontMatter, connectionId: undefined, databaseName: undefined }
          : conid
            ? { ...frontMatter, connectionId: conid, databaseName: database }
            : { ...frontMatter, connectionId: undefined, databaseName: undefined },
        yaml
      )
    );
  }

  function createMenu() {
    return [
      { command: 'query.execute' },
      { command: 'query.executeCurrent' },
      { command: 'query.kill' },
      { command: 'query.toggleAutoExecute' },
      { command: 'query.toggleFixedConnection' },
      { divider: true },
      { command: 'query.toggleComment' },
      { command: 'query.formatCode' },
      { command: 'query.insertSqlJoin' },
      { divider: true },
      { command: 'query.save' },
      { command: 'query.saveAs' },
      { divider: true },
      { command: 'query.copy' },
      { command: 'query.paste' },
      { command: 'query.find' },
      { command: 'query.replace' },
      { divider: true },
      { command: 'query.toggleVisibleResultTabs' },
    ];
  }

  const quickExportHandlerRef = createQuickExportHandlerRef();

  $: {
    conid;
    database;
    if (canKill()) {
      kill();
    }
    errorMessages = [];
    isolationLevelStore.set({ level: null });
  }

  let isInitialized = false;
  let queryParameterStyle =
    appLocalStorage.getItem(`tabdata_queryParamStyle_${tabid}`) ??
    initialArgs?.queryParameterStyle ??
    (initialArgs?.scriptTemplate == 'CALL OBJECT' ? ':' : '');

  $: appLocalStorage.setItem(`tabdata_isAiAssistantVisible_${tabid}`, isAiAssistantVisible ? 'true' : 'false');
</script>

<ToolStripContainer bind:this={domToolStrip} hideToolStrip={hideEditor}>
  <HorizontalSplitter isSplitter={isAiAssistantVisible && !chartFullView} initialSizeRight={300}>
    <svelte:fragment slot="1">
      <VerticalSplitter
        isSplitter={visibleResultTabs}
        initialValue={splitterInitialValue}
        hideFirst={hideEditor}
        hideFirstKeepMounted={chartFullView}
      >
        <svelte:fragment slot="1">
          {#if driver?.databaseEngineTypes?.includes('sql')}
            <SqlEditor
              engine={$connection && $connection.engine}
              {conid}
              {database}
              splitterOptions={{
                ...driver?.getQuerySplitterOptions('editor'),
                splitByEmptyLine: !$settingsValue?.['sqlEditor.disableSplitByEmptyLine'],
              }}
              value={$editorState.value || ''}
              menu={createMenu()}
              on:input={e => {
                setEditorData(e.detail);
                if (isInitialized) {
                  markTabUnsaved(tabid);
                }
                errorMessages = [];
              }}
              on:focus={() => {
                activator.activate();
                domToolStrip?.activate();
                invalidateCommands();
                setTimeout(() => {
                  isInitialized = true;
                }, 100);
              }}
              bind:this={domEditor}
              onExecuteFragment={(sql, startLine) => executeCore(sql, startLine, 'fragment')}
              {errorMessages}
            />
          {:else}
            <AceEditor
              mode={driver?.editorMode || 'sql'}
              value={$editorState.value || ''}
              splitterOptions={{
                ...driver?.getQuerySplitterOptions('editor'),
                splitByEmptyLine: !$settingsValue?.['sqlEditor.disableSplitByEmptyLine'],
              }}
              options={{
                wrap: enableWrap,
              }}
              menu={createMenu()}
              on:input={e => setEditorData(e.detail)}
              on:focus={() => {
                activator.activate();
                domToolStrip?.activate();
                invalidateCommands();
              }}
              bind:this={domEditor}
            />
          {/if}
        </svelte:fragment>
        <svelte:fragment slot="2">
          <ResultTabs
            bind:this={domResultTabs}
            tabs={[{ label: _t('query.Messages', { defaultMessage: 'Messages' }), slot: 0 }]}
            {sessionId}
            {executeNumber}
            {conid}
            {database}
            bind:resultCount
            {driver}
            dbinfo={$dbinfo}
            autoCommit={driver?.implicitTransactions && isAutocommit}
            onQueryResultChanges={() => {
              invalidateCommands();
            }}
            onSaveQueryResult={saveQueryResult}
            onSetFrontMatterField={handleSetFrontMatterField}
            onGetFrontMatter={() => getSqlFrontMatter($editorValue, yaml)}
            {chartFullView}
            onSetChartFullView={hideEditor ? null : setChartFullView}
          >
            <svelte:fragment slot="0">
              <SocketMessageView
                eventName={sessionId ? `session-info-${sessionId}` : null}
                {executeNumber}
                onMessageClick={handleMesageClick}
                startLine={executeStartLine}
                showProcedure
                showLine
                onChangeErrors={handleChangeErrors}
                onExplainError={isProApp() ? handleExplainError : null}
                engine={$connection && $connection.engine}
              />
            </svelte:fragment>
          </ResultTabs>
        </svelte:fragment>
      </VerticalSplitter>
    </svelte:fragment>
    <svelte:fragment slot="2">
      <div class="ai-assistant-panel">
        <WidgetColumnBar>
          <WidgetColumnBarItem
            title={_t('query.AiAssistant', { defaultMessage: 'AI Assistant' })}
            onClose={() => {
              isAiAssistantVisible = false;
            }}
            name="aiAssistant"
            altsidebar
          >
            <WidgetsInnerContainer skipDefineWidth flexContainer>
              <QueryAiAssistant
                bind:this={domAiAssistant}
                {conid}
                {database}
                {driver}
                onClose={() => {
                  isAiAssistantVisible = false;
                }}
                text={$editorValue}
                getLine={() => domEditor.getEditor().getSelectionRange().start.row}
                onInsertAtCursor={text => {
                  const editor = domEditor.getEditor();
                  editor.session.insert(editor.getCursorPosition(), text);
                  domEditor?.getEditor()?.focus();
                }}
                getTextOrSelectedText={() => domEditor.getEditor().getSelectedText() || $editorValue}
                onSetSelectedText={text => {
                  const editor = domEditor.getEditor();
                  if (editor.getSelectedText()) {
                    const range = editor.selection.getRange();
                    editor.session.replace(range, text);
                  } else {
                    editor.setValue(text);
                  }
                }}
                {tabid}
              />
            </WidgetsInnerContainer>
          </WidgetColumnBarItem>
        </WidgetColumnBar>
      </div>
    </svelte:fragment>
  </HorizontalSplitter>
  <svelte:fragment slot="toolstrip">
    {#if chartFullView}
      <ToolStripButton icon="icon sql-file" on:click={backToQuery} data-testid="QueryTab_backToQueryButton">
        {_t('chart.backToQuery', { defaultMessage: 'Query' })}
      </ToolStripButton>
      <ToolStripButton
        icon="icon arrow-collapse"
        on:click={showChartBelowQuery}
        data-testid="QueryTab_chartBelowQueryButton"
      >
        {_t('chart.showBelowQuery', { defaultMessage: 'Show below query' })}
      </ToolStripButton>
    {:else}
      <ToolStripCommandSplitButton
        commands={['query.execute', 'query.executeCurrent']}
        data-testid="QueryTab_executeButton"
      />
      <ToolStripCommandButton command="query.kill" data-testid="QueryTab_killButton" />
      <ToolStripSaveButton idPrefix="query" />
      <ToolStripCommandButton command="query.formatCode" />
      {#if !driver?.singleConnectionOnly}
        <ToolStripButton
          icon="icon limit"
          on:click={() =>
            showModal(RowsLimitModal, {
              value: queryRowsLimit,
              onConfirm: value => {
                queryRowsLimit = value;
              },
            })}
        >
          {queryRowsLimit
            ? _t('query.limitRows', { defaultMessage: 'Limit {queryRowsLimit} rows', values: { queryRowsLimit } })
            : _t('query.unlimitedRows', { defaultMessage: 'Unlimited rows' })}</ToolStripButton
        >
      {/if}
      {#if resultCount == 1}
        <ToolStripExportButton
          command="jslTableGrid.export"
          {quickExportHandlerRef}
          label={_t('export.result', { defaultMessage: 'Export result' })}
        />
      {/if}
      <ToolStripDropDownButton
        menu={() =>
          QUERY_PARAMETER_STYLES.map(param => ({
            label: param.text,
            onClick: () => {
              queryParameterStyle = param.value;
              appLocalStorage.setItem(`tabdata_queryParamStyle_${tabid}`, queryParameterStyle);
            },
          }))}
        label={QUERY_PARAMETER_STYLES.find(x => x.value == queryParameterStyle)?.text}
        icon="icon at"
        title="Query parameter style"
      />
      <ToolStripCommandButton
        command="query.switchAiAssistant"
        hideDisabled
        data-testid="QueryTab_switchAiAssistantButton"
      ></ToolStripCommandButton>
      <ToolStripCommandButton
        command="query.beginTransaction"
        data-testid="QueryTab_beginTransactionButton"
        hideDisabled
      />
      <ToolStripCommandButton command="query.autocommitOnSwitch" data-testid="QueryTab_autocommitOnSwitch" hideDisabled />
      <ToolStripCommandButton
        command="query.autocommitOffSwitch"
        data-testid="QueryTab_autocommitOffSwitch"
        hideDisabled
      />
      <ToolStripCommandButton
        command="query.commitTransaction"
        data-testid="QueryTab_commitTransactionButton"
        hideDisabled
      />
      <ToolStripCommandButton
        command="query.rollbackTransaction"
        data-testid="QueryTab_rollbackTransactionButton"
        hideDisabled
      />

      {#if isProApp() && visibleResultTabs && !busy && hasPermission('dbops/charts')}
        <ToolStripButton
          icon="icon chart"
          data-testid="QueryTab_openChartButton"
          on:click={openChart}
        >
          {_t('chart.open', { defaultMessage: 'Open chart' })}</ToolStripButton
        >
      {/if}
      {#if isProApp() && !visibleResultTabs && hasPermission('dbops/charts')}
        <ToolStripButton
          icon="icon chart"
          data-testid="QueryTab_detectChartButton"
          on:click={() => {
            autoDetectCharts = !autoDetectCharts;
          }}
        >
          {_t('chart.detect', { defaultMessage: 'Detect chart' })}<FontIcon
            icon={autoDetectCharts ? 'icon checkbox-marked' : 'icon checkbox-blank'}
            padLeft
          /></ToolStripButton
        >
      {/if}
      {#if driver?.isolationLevels}
        <ToolStripDropDownButton
          menu={() => [
            {
              label: $connection?.defaultIsolationLevel
                ? _t('query.defaultIsolationLevelNamed', {
                    defaultMessage: 'Default ({level})',
                    values: { level: $connection.defaultIsolationLevel },
                  })
                : _t('query.defaultIsolationLevel', { defaultMessage: 'Default' }),
              switchStore: isolationLevelStore,
              switchStoreGetter: () => get(isolationLevelStore),
              switchOption: 'level',
              switchOptionIsDefault: true,
              closeOnSwitchClick: true,
              onClick: async () => {
                isolationLevelStore.set({ level: null });
                if (sessionId && $connection?.defaultIsolationLevel) {
                  await apiCall('sessions/set-isolation-level', {
                    sesid: sessionId,
                    level: $connection.defaultIsolationLevel,
                  });
                }
              },
            },
            { divider: true },
            ...driver.isolationLevels.map(level => ({
              label: level,
              switchStore: isolationLevelStore,
              switchStoreGetter: () => get(isolationLevelStore),
              switchOption: 'level',
              switchOptionValue: level,
              closeOnSwitchClick: true,
              onClick: async () => {
                if (sessionId) {
                  await apiCall('sessions/set-isolation-level', { sesid: sessionId, level });
                }
              },
            })),
          ]}
          label={_t('query.isolationLevel', { defaultMessage: 'Isolation level' })}
          icon="icon isolation-level"
          disabled={busy}
          data-testid="QueryTab_isolationLevelButton"
        />
      {/if}
    {/if}
  </svelte:fragment>
</ToolStripContainer>

{#if sessionId}
  <StatusBarTabItem icon={busy ? 'icon loading' : 'icon check'} text={busy ? 'Running...' : 'Finished'} />
{/if}

<style>
  .ai-assistant-panel {
    flex: 1;
    display: flex;
    background-color: var(--theme-altsidebar-background);
    border-left: var(--theme-altsidebar-border);
  }
</style>
