<script lang="ts" context="module">
  export const matchingProps = ['conid'];
</script>

<script lang="ts">
  import { trackUsage } from '../utility/usageAnalytics';
  import FormButton from '../forms/FormButton.svelte';
  import FontIcon from '../icons/FontIcon.svelte';
  import TabControl from '../elements/TabControl.svelte';
  import ConnectionDriverFields from '../settings/ConnectionDriverFields.svelte';
  import ConnectionSshTunnelFields from '../settings/ConnectionSshTunnelFields.svelte';
  import ConnectionSslFields from '../settings/ConnectionSslFields.svelte';
  import FormFieldTemplateLarge from '../forms/FormFieldTemplateLarge.svelte';

  import { showModal } from '../modals/modalTools';
  import createRef from '../utility/createRef';
  import Link from '../elements/Link.svelte';
  import ErrorMessageModal from '../modals/ErrorMessageModal.svelte';
  import { writable } from 'svelte/store';
  import FormProviderCore from '../forms/FormProviderCore.svelte';
  import {
    extensions,
    getCurrentConfig,
    openedConnections,
    openedSingleDatabaseConnections,
    openedTabs,
  } from '../stores';
  import _, { Dictionary } from 'lodash';
  import { apiCall, apiOn, apiOff } from '../utility/api';
  import { showSnackbarError, showSnackbarSuccess } from '../utility/snackbar';
  import { changeTab } from '../utility/common';
  import { getConnectionLabel } from 'dbgate-tools';
  import { onMount } from 'svelte';
  import { disconnectServerConnection, openConnection } from '../appobj/ConnectionAppObject.svelte';
  import { disconnectDatabaseConnection } from '../appobj/DatabaseAppObject.svelte';
  import { useConfig } from '../utility/metadataLoaders';
  import ConnectionAdvancedDriverFields from '../settings/ConnectionAdvancedDriverFields.svelte';
  import DatabaseLoginModal from '../modals/DatabaseLoginModal.svelte';
  import { _t } from '../translations';
  import ChooseCloudFolderModal from '../modals/ChooseCloudFolderModal.svelte';

  export let connection;
  export let tabid;
  export let conid;
  export let connectionStore = undefined;
  export let inlineTabs = false;

  export let onlyTestButton;
  export let saveOnCloud = false;

  let isTesting;
  let sqlConnectResult;

  const values =
    connectionStore ||
    writable(
      connection || {
        server: getCurrentConfig().isDocker ? 'dockerhost' : 'localhost',
        engine: '',
      }
    );

  $: isFormReadOnly = !!$values.import_source_id;

  // $: console.log('ConnectionTab.$values', $values);
  // $: console.log('ConnectionTab.driver', driver);

  $: engine = $values.engine;
  $: driver = $extensions.drivers.find(x => x.engine == engine);
  $: config = useConfig();

  $: showConnectionFieldArgs = { config: $config };
  $: showAdvancedTab =
    driver?.showConnectionField?.('allowedDatabases', $values, showConnectionFieldArgs) === true ||
    driver?.showConnectionField?.('httpProxyUrl', $values, showConnectionFieldArgs) === true ||
    driver?.showConnectionField?.('enableCleartextPlugin', $values, showConnectionFieldArgs) === true ||
    !!driver?.getAdvancedConnectionFields?.();

  const testIdRef = createRef(0);

  function handleTest(requestDbList = false) {
    const connection = getCurrentConnection();
    return new Promise(async (resolve, reject) => {
      if (connection.passwordMode == 'askPassword' || connection.passwordMode == 'askUser') {
        showModal(DatabaseLoginModal, {
          testedConnection: connection,
          onConnect: conn => handleTestCore(conn, requestDbList).then(res => resolve(res)),
          onCancel: () => resolve(null),
        });
      } else {
        const res = await handleTestCore(connection, requestDbList);
        resolve(res);
      }
    });
  }

  /** Where the connection is stored: cloud or local. */
  function getConnectionStorageParam() {
    return saveOnCloud || `${$values?._id ?? ''}`.startsWith('cloud://') ? 'cloud' : 'local';
  }

  async function handleTestCore(connection, requestDbList = false) {
    trackUsage({
      feature: 'connection',
      action: 'test',
      tab: 'connection',
      engine: connection.engine,
      param: getConnectionStorageParam(),
    });
    isTesting = true;
    testIdRef.update(x => x + 1);
    const testid = testIdRef.get();
    const resp = await apiCall('connections/test', { connection, requestDbList });
    if (testIdRef.get() != testid) return;

    // If redirectToDbLogin, wait for the async test result via event
    if (resp?.missingCredentials && resp?.detail?.redirectToDbLogin) {
      // Keep isTesting = true, wait for the event
      const eventName = `connection-test-result-${connection._id}`;
      const handleTestResult = result => {
        if (testIdRef.get() != testid) {
          apiOff(eventName, handleTestResult);
          return;
        }
        isTesting = false;
        sqlConnectResult = result;
        apiOff(eventName, handleTestResult);
      };
      apiOn(eventName, handleTestResult);
      return resp;
    }

    isTesting = false;
    sqlConnectResult = resp;
    return resp;
  }

  function handleCancelTest() {
    testIdRef.update(x => x + 1); // invalidate current test
    isTesting = false;
  }

  function getCurrentConnection() {
    return getCurrentConnectionCore($values, driver);
  }

  function getCurrentConnectionCore(values, driver) {
    const allProps = [
      'databaseFile',
      'useDatabaseUrl',
      'databaseUrl',
      'authType',
      'cloudflareAccountId',
      'cloudflareDatabaseId',
      'cloudflareApiToken',
      'cloudflareApiUrl',
      'server',
      'port',
      'user',
      'password',
      'localDataCenter',
      'defaultDatabase',
      'singleDatabase',
      'socketPath',
      'serviceName',
    ];
    const visibleProps = allProps.filter(x => driver?.showConnectionField(x, values, { config: $config }));
    const omitProps = _.difference(allProps, visibleProps);
    if (!values.defaultDatabase) omitProps.push('singleDatabase');

    let connection: Dictionary<string | boolean> = _.omit(values, omitProps);
    if (driver?.beforeConnectionSave) connection = driver?.beforeConnectionSave(connection);

    if (driver?.showConnectionTab('sshTunnel', values)) {
      if (!values.useSshTunnel) {
        connection = _.omitBy(connection, (v, k) => k.startsWith('ssh'));
      }
    } else {
      connection = _.omit(connection, ['useSshTunnel']);
      connection = _.omitBy(connection, (v, k) => k.startsWith('ssh'));
    }

    if (driver?.showConnectionTab('ssl', values)) {
      if (!values.useSsl) {
        connection = _.omitBy(connection, (v, k) => k.startsWith('ssl'));
      }
    } else {
      connection = _.omit(connection, ['useSsl']);
      connection = _.omitBy(connection, (v, k) => k.startsWith('ssl'));
    }

    if (values?.passwordMode == 'askPassword') {
      connection = _.omit(connection, ['password']);
    }

    if (values?.passwordMode == 'askUser') {
      connection = _.omit(connection, ['user', 'password']);
    }

    return connection;
  }

  $: currentConnection = getCurrentConnectionCore($values, driver);

  async function handleSave() {
    trackUsage({
      feature: 'connection',
      action: 'save',
      tab: 'connection',
      engine: driver?.engine,
      param: getConnectionStorageParam(),
    });
    if (saveOnCloud && !getCurrentConnection()?._id) {
      showModal(ChooseCloudFolderModal, {
        requiredRoleVariants: ['write', 'admin'],
        message: 'Choose cloud folder to saved connection',
        onConfirm: async folid => {
          let connection = getCurrentConnection();
          const saved = await apiCall('cloud/save-connection', { folid, connection });
          if (saved?._id) {
            $values = {
              ...$values,
              _id: saved._id,
              unsaved: false,
            };
            changeTab(tabid, tab => ({
              ...tab,
              title: getConnectionLabel(saved),
              props: {
                ...tab.props,
                conid: saved._id,
              },
            }));
            showSnackbarSuccess('Connection saved');
          }
        },
      });
    } else if (
      // @ts-ignore
      getCurrentConnection()?._id?.startsWith('cloud://')
    ) {
      let connection = getCurrentConnection();
      const resp = await apiCall('cloud/save-connection', { connection });
      if (resp?._id) {
        showSnackbarSuccess('Connection saved');
        changeTab(tabid, tab => ({
          ...tab,
          title: getConnectionLabel(connection),
        }));
      }
    } else {
      let connection = getCurrentConnection();
      connection = {
        ...connection,
        unsaved: false,
      };
      const saved = await apiCall('connections/save', connection);
      $values = {
        ...$values,
        _id: saved._id,
        unsaved: false,
      };
      changeTab(tabid, tab => ({
        ...tab,
        title: getConnectionLabel(saved),
        props: {
          ...tab.props,
          conid: saved._id,
        },
      }));
      showSnackbarSuccess('Connection saved');
    }
  }

  async function handleConnect() {
    trackUsage({
      feature: 'connection',
      action: 'connect',
      tab: 'connection',
      engine: driver?.engine,
      param: getConnectionStorageParam(),
    });
    let connection = getCurrentConnection();

    if (
      // @ts-ignore
      connection?._id?.startsWith('cloud://')
    ) {
      const saved = await apiCall('cloud/save-connection', { connection });
      changeTab(tabid, tab => ({
        ...tab,
        title: getConnectionLabel(connection),
      }));
      openConnection(saved);
    } else {
      if (!connection._id) {
        connection = {
          ...connection,
          unsaved: true,
        };
      }
      const saved = await apiCall('connections/save', connection);
      $values = {
        ...$values,
        unsaved: connection.unsaved,
        _id: saved._id,
      };
      openConnection(saved);
    }
    // closeMultipleTabs(x => x.tabid == tabid, true);
  }

  async function handleDisconnect() {
    trackUsage({
      feature: 'connection',
      action: 'disconnect',
      tab: 'connection',
      engine: driver?.engine,
      param: getConnectionStorageParam(),
    });
    if ($values.singleDatabase) {
      disconnectDatabaseConnection($values._id, $values.defaultDatabase);
    } else {
      disconnectServerConnection($values._id);
    }
  }

  onMount(async () => {
    if (conid) {
      const con = await apiCall('connections/get', { conid });
      if (con) {
        $values = con;
      } else {
        showSnackbarError(`Connection not found: ${conid}`);
      }
    }
  });

  export function changeConnectionBeforeSave(connection) {
    if (driver?.beforeConnectionSave) return driver.beforeConnectionSave(connection);
    return connection;
  }

  $: isConnected = $openedConnections.includes($values._id) || $openedSingleDatabaseConnections.includes($values._id);

  // $: console.log('CONN VALUES', $values);

  async function getDatabaseList() {
    const resp = await handleTest(true);
    if (resp && resp.msgtype == 'connected') {
      return resp.databases;
    }
    return [];
  }
</script>

<FormProviderCore template={FormFieldTemplateLarge} {values}>
  <div class="wrapper">
    <TabControl
      isInline
      {inlineTabs}
      containerMaxWidth="800px"
      flex1={false}
      contentTestId="ConnectionTab_tabControlContent"
      tabs={[
        {
          label: _t('common.general', { defaultMessage: 'General' }),
          component: ConnectionDriverFields,
          props: { getDatabaseList, currentConnection, isFormReadOnly },
          testid: 'ConnectionTab_tabGeneral',
        },
        driver?.showConnectionTab('sshTunnel', $values) && {
          label: 'SSH Tunnel',
          component: ConnectionSshTunnelFields,
          props: { isFormReadOnly },
          testid: 'ConnectionTab_tabSshTunnel',
        },
        driver?.showConnectionTab('ssl', $values) && {
          label: 'SSL',
          component: ConnectionSslFields,
          props: { isFormReadOnly },
          testid: 'ConnectionTab_tabSsl',
        },
        showAdvancedTab && {
          label: _t('common.advanced', { defaultMessage: 'Advanced' }),
          component: ConnectionAdvancedDriverFields,
          props: { isFormReadOnly },
          testid: 'ConnectionTab_tabAdvanced',
        },
      ]}
    />

    {#if driver}
      <div class="flex">
        <div class="buttons">
          {#if onlyTestButton}
            {#if isTesting}
              <FormButton
                value="Cancel test"
                on:click={handleCancelTest}
                data-testid="ConnectionTab_buttonCancelTest"
              />
            {:else}
              <FormButton
                value="Test connection"
                on:click={() => handleTest(false)}
                data-testid="ConnectionTab_buttonDisconnect"
              />
            {/if}
          {:else if isConnected}
            <FormButton value="Disconnect" on:click={handleDisconnect} data-testid="ConnectionTab_buttonDisconnect" />
          {:else}
            {#if $values._id || !saveOnCloud}
              <FormButton value="Connect" on:click={handleConnect} data-testid="ConnectionTab_buttonConnect" />
            {/if}
            {#if isTesting}
              <FormButton value="Cancel test" on:click={handleCancelTest} />
            {:else}
              <FormButton value="Test" on:click={() => handleTest(false)} data-testid="ConnectionTab_buttonTest" />
            {/if}
            <FormButton
              value={_t('common.save', { defaultMessage: 'Save' })}
              on:click={handleSave}
              data-testid="ConnectionTab_buttonSave"
            />
          {/if}
        </div>
        <div class="test-result">
          {#if !isTesting && sqlConnectResult && sqlConnectResult.msgtype == 'connected'}
            <div>
              Connected: <FontIcon icon="img ok" />
              {sqlConnectResult.version}
            </div>
          {/if}
          {#if !isTesting && sqlConnectResult && sqlConnectResult.msgtype == 'error'}
            <div class="error-result">
              Connect failed: <FontIcon icon="img error" />
              {sqlConnectResult.error}
              <Link
                onClick={() =>
                  showModal(ErrorMessageModal, {
                    message: sqlConnectResult.detail,
                    showAsCode: true,
                    title: 'Database connection error',
                  })}
              >
                Show detail
              </Link>
            </div>
          {/if}
          {#if isTesting}
            <div>
              <FontIcon icon="icon loading" />
              {_t('common.testingConnection', { defaultMessage: 'Testing connection' })}
            </div>
          {/if}
        </div>
      </div>
    {/if}
  </div>
</FormProviderCore>

<style>
  .wrapper {
    flex: 1;
    display: flex;
    flex-direction: column;
    overflow-y: auto;
  }

  .buttons {
    flex-shrink: 0;
    margin: var(--dim-large-form-margin);
  }

  .test-result {
    margin-left: 10px;
    align-self: center;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .error-result {
    white-space: normal;
  }
</style>
