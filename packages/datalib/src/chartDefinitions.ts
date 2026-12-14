export type ChartTypeEnum =
  | 'bar'
  | 'horizontalBar'
  | 'line'
  | 'timeline'
  | 'area'
  | 'pie'
  | 'doughnut'
  | 'polarArea';

export const PIE_LIKE_CHART_TYPES: ChartTypeEnum[] = ['pie', 'doughnut', 'polarArea'];

export function isPieLikeChartType(chartType: ChartTypeEnum) {
  return PIE_LIKE_CHART_TYPES.includes(chartType);
}

/** chart types, where each value can be displayed either as bars or as a line (combo chart) */
export const COMBO_CHART_TYPES: ChartTypeEnum[] = ['bar', 'line', 'timeline', 'area'];

export function isComboChartType(chartType: ChartTypeEnum) {
  return COMBO_CHART_TYPES.includes(chartType);
}
export type ChartXTransformFunction =
  | 'identity'
  | 'date:minute'
  | 'date:hour'
  | 'date:day'
  | 'date:week'
  | 'date:month'
  | 'date:year';
export type ChartYAggregateFunction = 'sum' | 'first' | 'last' | 'min' | 'max' | 'count' | 'avg';
export type ChartDataLabelFormatter = 'number' | 'size:bytes' | 'size:kb' | 'size:mb' | 'size:gb';
export type ChartPaletteEnum = 'categorical' | 'monochrome' | 'warm' | 'diverging';
export type ChartLegendPosition = 'top' | 'right' | 'bottom' | 'hidden';
export type ChartDataLabelPosition = 'inside' | 'end' | 'outside';
export type ChartTooltipMode = 'item' | 'axis';

export const ChartConstDefaults = {
  sortOrder: ' asc',
  windowAlign: 'end',
  windowSize: 100,
  parentAggregateLimit: 200,
};

export const ChartLimits = {
  AUTODETECT_CHART_LIMIT: 10, // limit for auto-detecting charts, to avoid too many charts (after APPLY_LIMIT_AFTER_ROWS rows)
  AUTODETECT_CHART_TOTAL_LIMIT: 32, // limit for auto-detecting charts, to avoid too many charts (for first APPLY_LIMIT_AFTER_ROWS rows)
  AUTODETECT_MEASURES_LIMIT: 10, // limit for auto-detecting measures, to avoid too many measures
  APPLY_LIMIT_AFTER_ROWS: 100,
  MAX_DISTINCT_VALUES: 10, // max number of distinct values to keep in topDistinctValues
  VALID_VALUE_RATIO_LIMIT: 0.5, // limit for valid value ratio, y defs below this will not be used in auto-detect
  PIE_RATIO_LIMIT: 0.05, // limit for other values in pie chart, if the value is below this, it will be grouped into "Other"
  PIE_COUNT_LIMIT: 10, // limit for number of pie chart slices, if the number of slices is above this, it will be grouped into "Other"
  MAX_PIE_COUNT_LIMIT: 50, // max pie limit
  CHART_FILL_LIMIT: 10000, // limit for filled charts (time intervals), to avoid too many points
  CHART_GROUP_LIMIT: 32, // limit for number of groups in a chart
};

export interface ChartXFieldDefinition {
  field: string;
  title?: string;
  transformFunction: ChartXTransformFunction;
  sortOrder?: 'natural' | 'ascKeys' | 'descKeys' | 'ascValues' | 'descValues';
  windowAlign?: 'start' | 'end';
  windowSize?: number;
  parentAggregateLimit?: number;
}

export interface ChartYFieldDefinition {
  field: string;
  title?: string;
  aggregateFunction: ChartYAggregateFunction;
  // combo charts - overrides the series type given by chart type
  displayAs?: 'bar' | 'line';
}

export interface ChartAxisDefinition {
  title?: string;
  showTitle?: boolean;
  labelRotation?: number; // degrees, X axis only
  min?: number; // Y axis only
  max?: number; // Y axis only
  logScale?: boolean; // Y axis only
  beginAtZero?: boolean; // Y axis only, default true
}

export interface ChartReferenceLine {
  value: number;
  label?: string;
}

export interface ChartDefinition {
  chartType: ChartTypeEnum;
  title?: string;
  pieRatioLimit?: number; // limit for pie chart, if the value is below this, it will be grouped into "Other"
  pieCountLimit?: number; // limit for number of pie chart slices, if the number of slices is above this, it will be grouped into "Other"
  trimXCountLimit?: number; // limit for number of x values, if the number of x values is above this, it will be trimmed

  xdef: ChartXFieldDefinition;
  ydefs: ChartYFieldDefinition[];
  groupingField?: string;
  groupTransformFunction?: ChartXTransformFunction;

  useDataLabels?: boolean;
  dataLabelFormatter?: ChartDataLabelFormatter;

  // presentation settings (do not affect data processing)
  showTitle?: boolean; // default true
  subtitle?: string;
  stacked?: boolean;
  stackPercent?: boolean;
  smoothLines?: boolean;
  palette?: ChartPaletteEnum;
  legendPosition?: ChartLegendPosition;
  showGridLines?: boolean;
  showTotals?: boolean;
  animate?: boolean;
  barWidthPercent?: number;
  barBorderRadius?: number;
  dataLabelPosition?: ChartDataLabelPosition;
  valueSuffix?: string;
  tooltipMode?: ChartTooltipMode;
  xAxis?: ChartAxisDefinition;
  yAxis?: ChartAxisDefinition;
  useSecondaryYAxis?: boolean;
  referenceLines?: ChartReferenceLine[];
}

export interface ChartDateParsed {
  year: number;
  month?: number;
  day?: number;
  hour?: number;
  minute?: number;
  second?: number;
  fraction?: string;
  week?: number;
}

export interface ChartAvailableColumn {
  field: string;
  dataType: 'none' | 'string' | 'number' | 'date' | 'mixed';
  // display name, when different from field (eg. column of a table joined via foreign key)
  title?: string;
  // number of joins needed to reach the column (0 or undefined = column of the base table)
  depth?: number;
}

export interface ProcessedChart {
  minX?: string;
  maxX?: string;
  rowsAdded: number;
  buckets: { [key: string]: any }; // key is the bucket key, value is aggregated data
  bucketKeysOrdered: string[];
  bucketKeysSet: Set<string>;
  bucketKeyDateParsed: { [key: string]: ChartDateParsed }; // key is the bucket key (without group::), value is parsed date
  isGivenDefinition: boolean; // true if the chart was created with a given definition, false if it was created from raw data
  invalidXRows: number;
  invalidYRows: { [key: string]: number }; // key is the y field, value is the count of invalid rows
  validYRows: { [key: string]: number }; // key is the field, value is the count of valid rows
  groups: string[];
  groupSet: Set<string>;

  topDistinctValues: { [key: string]: Set<any> }; // key is the field, value is the set of distinct values
  availableColumns: ChartAvailableColumn[];
  errorMessage?: string; // error message if there was an error processing the chart
  pieOtherBucketKey?: string; // key of pie slice with grouped small values (displayed in neutral color)
  averageCounts?: { [bucketKey: string]: { [valueKey: string]: number } }; // used only during processing (weighted average of pie "Other")

  definition: ChartDefinition;
}
