Cypress.on('uncaught:exception', (err, runnable) => {
  // if the error message matches the one about WorkerGlobalScope importScripts
  if (err.message.includes("Failed to execute 'importScripts' on 'WorkerGlobalScope'")) {
    // return false to let Cypress know we intentionally want to ignore this error
    return false;
  }
  // otherwise let Cypress throw the error
});

beforeEach(() => {
  cy.visit('http://localhost:3000');
  cy.viewport(1250, 900);
});

describe('Charts', () => {
  it('Auto detect chart', () => {
    cy.contains('MySql-connection').click();
    cy.contains('charts_sample').click();
    cy.testid('WidgetIconPanel_file').click();
    cy.contains('chart1').click();
    cy.contains('department_name');
    // cy.testid('QueryTab_executeButton').click();
    // cy.testid('QueryTab_openChartButton').click();
    cy.testid('chart-canvas').should($c => expect($c[0].toDataURL()).to.match(/^data:image\/png;base64/));
    cy.themeshot('choose-detected-chart');
  });

  it('Two line charts', () => {
    cy.contains('MySql-connection').click();
    cy.contains('MyChinook').click();
    cy.testid('TabsPanel_buttonNewObject').click();
    cy.testid('NewObjectModal_query').click();
    cy.wait(1000);
    cy.get('body').realType('SELECT InvoiceDate, Total from Invoice');
    cy.contains('Execute').click();
    cy.contains('Open chart').click();
    cy.testid('chart-canvas').should($c => expect($c[0].toDataURL()).to.match(/^data:image\/png;base64/));
    cy.themeshot('two-line-charts');
  });

  it('Invoice naive autodetection', () => {
    cy.contains('MySql-connection').click();
    cy.contains('MyChinook').click();
    cy.testid('TabsPanel_buttonNewObject').click();
    cy.testid('NewObjectModal_query').click();
    cy.wait(1000);
    cy.get('body').realType('SELECT * from Invoice');
    cy.contains('Execute').click();
    cy.contains('Open chart').click();
    cy.testid('chart-canvas').should($c => expect($c[0].toDataURL()).to.match(/^data:image\/png;base64/));
    cy.themeshot('chart-naive-autodetection');
  });

  it('Invoice by country - grouped chart', () => {
    cy.contains('MySql-connection').click();
    cy.contains('MyChinook').click();
    cy.testid('TabsPanel_buttonNewObject').click();
    cy.testid('NewObjectModal_query').click();
    cy.wait(1000);
    cy.get('body').realType(
      "SELECT InvoiceDate, Total, BillingCountry from Invoice where BillingCountry in ('USA', 'Canada', 'Brazil', 'France', 'Germany')"
    );
    cy.contains('Execute').click();
    cy.contains('Open chart').click();
    cy.testid('ChartSelector_chart_1').click();
    cy.testid('JslChart_customizeButton').click();

    cy.testid('chart-canvas').should($c => expect($c[0].toDataURL()).to.match(/^data:image\/png;base64/));
    cy.themeshot('chart-grouped-autodetected');

    cy.testid('ChartDefinitionEditor_chartType_bar').click();
    cy.testid('ChartDefinitionEditor_xAxisTransformSelect').select('Date (Year)');

    cy.testid('chart-canvas').should($c => expect($c[0].toDataURL()).to.match(/^data:image\/png;base64/));
    cy.themeshot('chart-grouped-bars');

    cy.testid('ChartDefinitionEditor_tab_style').click();
    cy.testid('ChartDefinitionEditor_stackedToggle').check({ force: true });
    cy.testid('ChartDefinitionEditor_showTotalsToggle').check({ force: true });
    cy.testid('ChartDefinitionEditor_palette_monochrome').click();
    cy.testid('chart-canvas').should($c => expect($c[0].toDataURL()).to.match(/^data:image\/png;base64/));
    cy.themeshot('chart-settings-style');

    cy.testid('ChartDefinitionEditor_tab_axes').click();
    cy.testid('ChartDefinitionEditor_yAxisShowTitle').check({ force: true });
    cy.testid('ChartDefinitionEditor_xAxisRotation_45').click();
    cy.themeshot('chart-settings-axes');

    cy.testid('ChartDefinitionEditor_tab_labels').click();
    cy.testid('ChartDefinitionEditor_subtitle').type('Invoices by billing country{enter}');
    cy.testid('ChartDefinitionEditor_addReferenceLine').click();
    cy.testid('ChartDefinitionEditor_referenceLineValue_0').clear().type('250{enter}');
    cy.testid('ChartDefinitionEditor_referenceLineLabel_0').type('Target{enter}');
    cy.themeshot('chart-settings-labels');

    // chart title can be hidden - legend stays below the toolbar
    cy.testid('ChartDefinitionEditor_showTitle').uncheck({ force: true });
    cy.themeshot('chart-without-title');
    cy.testid('ChartDefinitionEditor_showTitle').check({ force: true });

    cy.testid('ChartDefinitionEditor_tab_data').click();
    cy.testid('ChartDefinitionEditor_column_BillingCountry').contains('Series');
    cy.themeshot('chart-settings-data');

    // click on column offers where to move it or remove it
    cy.testid('ChartDefinitionEditor_column_BillingCountry').click();
    cy.testid('ChartDefinitionEditor_columnMenu_removeSeries').should('be.visible');
    cy.themeshot('chart-settings-column-menu');
    cy.testid('ChartDefinitionEditor_columnMenu_removeSeries').click();
    cy.testid('ChartDefinitionEditor_column_BillingCountry').should('not.contain', 'Series');
    cy.testid('ChartDefinitionEditor_column_BillingCountry').click();
    cy.testid('ChartDefinitionEditor_columnMenu_setSeries').click();
    cy.testid('ChartDefinitionEditor_column_BillingCountry').contains('Series');

    // chart moved below the query - chart changes are stored into the query front matter
    cy.testid('QueryTab_chartBelowQueryButton').click();
    cy.contains('Invoices by billing country');
    cy.testid('chart-canvas').should($c => expect($c[0].toDataURL()).to.match(/^data:image\/png;base64/));
    cy.themeshot('chart-below-query');

    // back to full view, then back to the query
    cy.testid('JslChart_fullViewButton').click();
    cy.contains('selected-chart');
    cy.testid('QueryTab_backToQueryButton').click();
    cy.testid('QueryTab_executeButton').should('be.visible');
    cy.contains('Invoices by billing country');
    // result grid is selected - the chart must not be opened again after next execution
    cy.contains('selected-chart').should('not.exist');

    // maximize icon in the chart result tab header opens the full view
    cy.testid('ResultTabs_chartFullView_0').click();
    cy.testid('QueryTab_backToQueryButton').should('be.visible');
    cy.themeshot('chart-full-view');
  });

  it('Horizontal bar and combo chart', () => {
    cy.contains('MySql-connection').click();
    cy.contains('MyChinook').click();
    cy.testid('TabsPanel_buttonNewObject').click();
    cy.testid('NewObjectModal_query').click();
    cy.wait(1000);
    cy.get('body').realType('SELECT BillingCountry, InvoiceDate, Total from Invoice');
    cy.contains('Execute').click();
    cy.contains('Open chart').click();
    // Total by Billing Country
    cy.testid('ChartSelector_chart_2').click();
    cy.testid('JslChart_customizeButton').click();

    // horizontal bars - sum of invoices by country
    cy.testid('ChartDefinitionEditor_chartType_horizontalBar').click();
    cy.testid('ChartDefinitionEditor_xAxisFieldSelect').select('BillingCountry');
    cy.testid('ChartDefinitionEditor_xAxisTransformSelect').select('Identity (no transform)');
    cy.testid('ChartDefinitionEditor_yAxisFieldSelect_0').select('Total');
    cy.testid('ChartDefinitionEditor_tab_axes').click();
    cy.testid('ChartDefinitionEditor_xAxisSortOrderSelect').select('Descending values');
    cy.testid('chart-canvas').should($c => expect($c[0].toDataURL()).to.match(/^data:image\/png;base64/));
    cy.themeshot('chart-horizontal-bar');

    // combo - revenue as bars, number of invoices as line on secondary axis
    cy.testid('ChartDefinitionEditor_tab_data').click();
    cy.testid('ChartDefinitionEditor_chartType_bar').click();
    cy.testid('ChartDefinitionEditor_xAxisFieldSelect').select('InvoiceDate');
    cy.testid('ChartDefinitionEditor_xAxisTransformSelect').select('Date (Year)');
    cy.testid('ChartDefinitionEditor_addValueSelect').select('COUNT (rows)');
    cy.testid('ChartDefinitionEditor_valueDisplayAs_1').select('Line');
    cy.testid('ChartDefinitionEditor_tab_axes').click();
    cy.testid('ChartDefinitionEditor_xAxisSortOrderSelect').select('Ascending keys');
    cy.testid('ChartDefinitionEditor_secondaryYAxis').check({ force: true });
    cy.testid('chart-canvas').should($c => expect($c[0].toDataURL()).to.match(/^data:image\/png;base64/));
    cy.themeshot('chart-combo');
  });

  it('Table chart - filtered data and joined table', () => {
    // counts aggregation queries of table charts (data grid queries have another audit group)
    let chartQueries = 0;
    let queriesBefore = 0;
    cy.intercept('POST', '**/database-connections/sql-select', req => {
      if (req.body?.auditLogSessionGroup == 'table-chart') chartQueries++;
    });

    cy.contains('MySql-connection').click();
    cy.contains('MyChinook').click();
    cy.contains('Invoice').click();
    cy.testid('DataFilterControl_input_CustomerId').type('<20{enter}');
    cy.testid('TableDataTab_openChart').click();

    // automatic chart - sum of totals by invoice date, aggregated in the database
    cy.testid('chart-canvas').should($c => expect($c[0].toDataURL()).to.match(/^data:image\/png;base64/));
    cy.themeshot('table-chart-autodetected');

    // filter is copied from the data grid
    cy.testid('TableChartTab_customize').click();
    cy.testid('ChartDefinitionEditor_filter_CustomerId')
      .find('[data-testid="DataFilterControl_input_CustomerId"]')
      .should('have.value', '<20');

    // join customers via foreign key and show invoices by customer city
    cy.testid('ChartDefinitionEditor_relatedTable_CustomerId').click();
    cy.testid('ChartDefinitionEditor_chartType_horizontalBar').click();
    cy.testid('ChartDefinitionEditor_xAxisFieldSelect').select('CustomerId.City');
    cy.testid('ChartDefinitionEditor_xAxisTransformSelect').select('Identity (no transform)');
    cy.testid('ChartDefinitionEditor_tab_axes').click();
    cy.testid('ChartDefinitionEditor_xAxisSortOrderSelect').select('Descending values');
    cy.testid('TableChartTab_loading').should('not.exist');
    cy.testid('chart-canvas').should($c => expect($c[0].toDataURL()).to.match(/^data:image\/png;base64/));
    cy.themeshot('table-chart-joined');

    // presentation changes (colors, sorting) do not run a new database query
    cy.then(() => {
      queriesBefore = chartQueries;
    });
    cy.testid('ChartDefinitionEditor_tab_style').click();
    cy.testid('ChartDefinitionEditor_palette_warm').click();
    cy.testid('ChartDefinitionEditor_tab_axes').click();
    cy.testid('ChartDefinitionEditor_xAxisSortOrderSelect').select('Ascending keys');
    cy.testid('ChartDefinitionEditor_tab_labels').click();
    cy.testid('ChartDefinitionEditor_subtitle').type('Without new query{enter}');
    cy.wait(500);
    cy.then(() => expect(chartQueries).to.equal(queriesBefore));

    // data changed and changed back while the query runs - the running (slow) query is cancelled,
    // otherwise its result would be displayed with the restored settings
    cy.intercept('POST', '**/database-connections/sql-select', req => {
      if (req.body?.auditLogSessionGroup == 'table-chart') {
        req.on('response', res => {
          res.setDelay(3000);
        });
      }
    });
    cy.testid('ChartDefinitionEditor_tab_data').click();
    cy.testid('ChartDefinitionEditor_xAxisFieldSelect').select('BillingCity');
    cy.testid('TableChartTab_loading').should('exist');
    cy.testid('ChartDefinitionEditor_xAxisFieldSelect').select('CustomerId.City');
    cy.testid('TableChartTab_loading', { timeout: 1000 }).should('not.exist');
    cy.wait(3500);
    cy.testid('TableChartTab_loading').should('not.exist');

    // filter can be removed in chart settings
    cy.testid('ChartDefinitionEditor_removeFilter_CustomerId').click();
    cy.testid('ChartDefinitionEditor_filter_CustomerId').should('not.exist');
    cy.testid('TableChartTab_loading').should('not.exist');
    // data change runs the query again
    cy.then(() => expect(chartQueries).to.be.greaterThan(queriesBefore));
    cy.themeshot('table-chart-no-filter');
  });

  it('Table chart - notice about search across all columns', () => {
    cy.contains('MySql-connection').click();
    cy.contains('MyChinook').click();
    cy.contains('Invoice').click();
    // search across all columns is not applied to the chart - the chart tab displays a notice
    cy.contains('Multi column filter').parent().parent().find('input').type('Prague{enter}');
    cy.testid('TableDataTab_openChart').click();
    cy.testid('TableChartTab_multiColumnFilterNotice').should('contain', 'Prague');
    cy.testid('chart-canvas').should($c => expect($c[0].toDataURL()).to.match(/^data:image\/png;base64/));
    cy.themeshot('table-chart-multi-column-filter-notice');
    cy.testid('TableChartTab_multiColumnFilterNoticeClose').click();
    cy.testid('TableChartTab_multiColumnFilterNotice').should('not.exist');
  });

  it('Table chart from context menu', () => {
    cy.contains('MySql-connection').click();
    cy.contains('MyChinook').click();
    cy.contains('Invoice').rightclick();
    cy.contains('Show chart').click();
    cy.testid('chart-canvas').should($c => expect($c[0].toDataURL()).to.match(/^data:image\/png;base64/));
    cy.themeshot('table-chart-context-menu');
  });

  it('Public Knowledge base - show chart', () => {
    cy.contains('MySql-connection').click();
    cy.contains('MyChinook').click();
    cy.testid('WidgetIconPanel_cloud-public').click();
    cy.testid('public-cloud-file-tag-mysql/folder-MySQL/tag-premium/top-tables-row-count.sql').click();
    cy.testid('chart-canvas').should($c => expect($c[0].toDataURL()).to.match(/^data:image\/png;base64/));
    cy.themeshot('public-knowledge-base-tables-sizes');
  });

  it('Auto detect chart', () => {
    cy.contains('MySql-connection').click();
    cy.contains('MyChinook').click();
    cy.contains('Invoice').rightclick();
    cy.contains('SQL template').click();
    cy.contains('SELECT').click();
    cy.testid('QueryTab_detectChartButton').click();
    cy.testid('QueryTab_executeButton').click();
    cy.contains('Chart 1').click();
    cy.testid('ChartSelector_chart_0').click();
    cy.testid('JslChart_customizeButton').click();
    cy.testid('ChartDefinitionEditor_chartType_bar').click();
    cy.testid('ChartDefinitionEditor_chartType_line').click();
    cy.testid('chart-canvas').should($c => expect($c[0].toDataURL()).to.match(/^data:image\/png;base64/));
    cy.themeshot('query-result-chart');
  });

  it('New object window', () => {
    cy.contains('MySql-connection').click();
    cy.contains('MyChinook').click();
    cy.contains('Invoice').click();
    cy.testid('WidgetIconPanel_addButton').click();
    cy.contains('Compare database');
    cy.themeshot('new-object-window');
  });

  it('Switch language', () => {
    cy.contains('MySql-connection').click();
    cy.contains('MyChinook').click();
    cy.testid('WidgetIconPanel_settings').click();

    cy.testid('SettingsModal_languageSelect').select('Deutsch');
    cy.testid('ConfirmModal_okButton').click();
    cy.testid('WidgetIconPanel_settings').click();
    cy.contains('Sprache');
    cy.themeshot('switch-language-de');

    cy.testid('SettingsModal_languageSelect').select('Français');
    cy.testid('ConfirmModal_okButton').click();
    cy.testid('WidgetIconPanel_settings').click();
    cy.contains('Langue');
    cy.themeshot('switch-language-fr');

    cy.testid('SettingsModal_languageSelect').select('Español');
    cy.testid('ConfirmModal_okButton').click();
    cy.testid('WidgetIconPanel_settings').click();
    cy.contains('Idioma');
    cy.themeshot('switch-language-es');

    cy.testid('SettingsModal_languageSelect').select('Čeština');
    cy.testid('ConfirmModal_okButton').click();
    cy.testid('WidgetIconPanel_settings').click();
    cy.contains('Jazyk');
    cy.themeshot('switch-language-cs');

    cy.testid('SettingsModal_languageSelect').select('中文');
    cy.testid('ConfirmModal_okButton').click();
    cy.testid('WidgetIconPanel_settings').click();
    cy.contains('语言');
    cy.themeshot('switch-language-zh');

    cy.testid('SettingsModal_languageSelect').select('English');
    cy.testid('ConfirmModal_okButton').click();
    cy.testid('WidgetIconPanel_settings');
  });

  it('Settings', () => {
    cy.testid('WidgetIconPanel_settings').click();
    cy.themeshot('app-settings-general');

    cy.contains('Behaviour').click();
    cy.themeshot('app-settings-behaviour');
    cy.get('[data-testid=BehaviourSettings_useTabPreviewMode]').uncheck();

    // SQL Editor
    cy.contains('SQL Editor').click();
    cy.get('[data-testid=SQLEditorSettings_sqlCommandsCase]').select('lowerCase');

    cy.contains('MySql-connection').click();
    cy.contains('charts_sample').click();
    cy.contains('employees').click();
    cy.contains('MyChinook').click();
    cy.contains('Customer').rightclick();
    cy.contains('SQL template').click();
    cy.contains('CREATE TABLE').click();
    cy.contains('create table');

    // Default Actions
    cy.testid('WidgetIconPanel_settings').click();
    cy.contains('Default Actions').click();
    cy.get('[data-testid=DefaultActionsSettings_useLastUsedAction]').uncheck();

    // Themes
    cy.contains('Themes').click();
    cy.themeshot('app-settings-themes');
    cy.testid('ThemeSkeleton-Dark-built-in').click();
    cy.testid('ThemeSkeleton-Light-built-in').click();

    // General
    cy.contains(/^General$/).click();
    cy.contains('charts_sample');
    cy.get('[data-testid=GeneralSettings_lockedDatabaseMode]').check();
    cy.contains('Connections').click();
    cy.contains('charts_sample').should('not.exist');

    // Datagrid
    cy.contains('Data grid').click();
    cy.get('[data-testid=DataGridSettings_showHintColumns]').uncheck();
    cy.wait(500);
    cy.contains('Album').click();
    cy.contains('AC/DC').should('not.exist');

    cy.testid('WidgetIconPanel_settings').click();
    cy.contains('Keyboard shortcuts').click();
    cy.themeshot('app-settings-keyboard-shortcuts');
    cy.contains('Chart').click();
    cy.testid('CommandModal_keyboardButton').click();
    cy.realPress(['Control', 'g']);
    cy.realPress('Enter');
    cy.contains('OK').click();
    cy.contains('Ctrl+G');

    cy.contains('AI').click();
    cy.themeshot('app-settings-ai');
    cy.get('[data-testid=AISettings_addProviderButton]').click();
    cy.contains('Provider 1');
    cy.get('[data-testid=AiProviderCard_removeButton]').click();
    cy.contains('Are you sure you want to remove Provider 1 provider?');
    cy.contains('OK').click();
    cy.contains('Provider 1').should('not.exist');
  });

  it('Custom theme', () => {
    cy.testid('WidgetIconPanel_settings').click();
    cy.contains('Themes').click();
    cy.testid('ThemeSettings-themeList').contains('Green-Sample').click();
    cy.testid('WidgetIconPanel_file').click();
    cy.themeshot('green-theme', { keepTheme: true });

    cy.testid('ThemeSettings-themeList').contains('Solarized-light').click();
    cy.testid('WidgetIconPanel_database').click();
    cy.contains('MySql-connection').click();
    cy.contains('MyChinook').click();
    cy.contains('Customer').click();
    cy.contains('Leonie');
    cy.testid('WidgetIconPanel_file').click();

    cy.themeshot('solarized-theme', { keepTheme: true });
  });
});
