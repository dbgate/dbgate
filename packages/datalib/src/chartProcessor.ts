import {
  ChartAvailableColumn,
  ChartDateParsed,
  ChartDefinition,
  ChartLimits,
  isPieLikeChartType,
  ChartYFieldDefinition,
  ProcessedChart,
} from './chartDefinitions';
import _sortBy from 'lodash/sortBy';
import _sum from 'lodash/sum';
import _max from 'lodash/max';
import _zipObject from 'lodash/zipObject';
import _mapValues from 'lodash/mapValues';
import _pick from 'lodash/pick';
import {
  aggregateChartNumericValuesFromSource,
  autoAggregateCompactTimelineChart,
  chartsHaveSimilarRange,
  computeChartBucketCardinality,
  computeChartBucketKey,
  finalizeChartAverages,
  fillChartTimelineBuckets,
  getChartValueKey,
  getChartYRange,
  runTransformFunction,
  tryParseChartDate,
} from './chartTools';
import { getChartScore, getChartYFieldScore } from './chartScoring';

/**
 * Drivers return values, which don't fit into JS number, as wrapped strings
 * (eg. PostgreSQL numeric => { $decimal: '1.98' }, bigint => { $bigint: '123' }).
 * Charts work with numbers, so these are unwrapped to plain strings, which are parsed as numbers later.
 */
export function normalizeChartRow(row: any) {
  if (!row || typeof row != 'object') return row;
  let res = null;
  for (const [key, value] of Object.entries(row)) {
    if (value && typeof value == 'object' && ('$decimal' in value || '$bigint' in value)) {
      if (!res) res = { ...row };
      res[key] = String((value as any).$decimal ?? (value as any).$bigint);
    }
  }
  return res ?? row;
}

export class ChartProcessor {
  chartsProcessing: ProcessedChart[] = [];
  charts: ProcessedChart[] = [];
  availableColumnsDict: { [field: string]: ChartAvailableColumn } = {};
  availableColumns: ChartAvailableColumn[] = [];
  autoDetectCharts = false;
  rowsAdded = 0;
  errorMessage?: string;

  constructor(public givenDefinitions: ChartDefinition[] = []) {
    for (const definition of givenDefinitions) {
      this.chartsProcessing.push({
        definition,
        rowsAdded: 0,
        bucketKeysOrdered: [],
        buckets: {},
        bucketKeyDateParsed: {},
        isGivenDefinition: true,
        invalidXRows: 0,
        invalidYRows: {},
        availableColumns: [],
        validYRows: {},
        topDistinctValues: {},
        groups: [],
        groupSet: new Set<string>(),
        bucketKeysSet: new Set<string>(),
      });
    }
    this.autoDetectCharts = this.givenDefinitions.length == 0;
  }

  // findOrCreateChart(definition: ChartDefinition, isGivenDefinition: boolean): ProcessedChart {
  //   const signatureItems = [
  //     definition.chartType,
  //     definition.xdef.field,
  //     definition.xdef.transformFunction,
  //     definition.ydefs.map(y => y.field).join(','),
  //   ];
  //   const signature = signatureItems.join('::');

  //   if (this.chartsBySignature[signature]) {
  //     return this.chartsBySignature[signature];
  //   }
  //   const chart: ProcessedChart = {
  //     definition,
  //     rowsAdded: 0,
  //     bucketKeysOrdered: [],
  //     buckets: {},
  //     bucketKeyDateParsed: {},
  //     isGivenDefinition,
  //   };
  //   this.chartsBySignature[signature] = chart;
  //   return chart;
  // }
  runAutoDetectCharts(
    dateColumns: { [key: string]: ChartDateParsed },
    numericColumnsForAutodetect: { [key: string]: number },
    stringColumns: { [key: string]: string }
  ) {
    const processColumnType = (columns, transformTest, chartType, transformFunction) => {
      for (const xcol in columns) {
        for (const groupingField of [undefined, ...Object.keys(stringColumns)]) {
          if (xcol == groupingField) {
            continue;
          }

          let usedChart = this.chartsProcessing.find(
            chart =>
              !chart.isGivenDefinition &&
              chart.definition.xdef.field === xcol &&
              transformTest(chart.definition.xdef.transformFunction) &&
              chart.definition.groupingField == groupingField
          );

          if (
            !usedChart &&
            (this.rowsAdded < ChartLimits.APPLY_LIMIT_AFTER_ROWS ||
              this.chartsProcessing.length < ChartLimits.AUTODETECT_CHART_LIMIT)
          ) {
            usedChart = {
              definition: {
                chartType,
                xdef: {
                  field: xcol,
                  transformFunction,
                },
                ydefs: [
                  {
                    field: '__count',
                    aggregateFunction: 'count',
                  },
                ],
                groupingField,
              },
              rowsAdded: 0,
              bucketKeysOrdered: [],
              buckets: {},
              groups: [],
              bucketKeyDateParsed: {},
              isGivenDefinition: false,
              invalidXRows: 0,
              invalidYRows: {},
              availableColumns: [],
              validYRows: {},
              topDistinctValues: {},
              groupSet: new Set<string>(),
              bucketKeysSet: new Set<string>(),
            };
            this.chartsProcessing.push(usedChart);
          }

          if (!usedChart) {
            continue; // chart not created - probably too many charts already
          }

          for (const [key, value] of Object.entries(numericColumnsForAutodetect)) {
            // if (value == null) continue;
            // if (key == datecol) continue; // skip date column itself

            const existingYDef = usedChart.definition.ydefs.find(y => y.field === key);
            if (
              !existingYDef &&
              (this.rowsAdded < ChartLimits.APPLY_LIMIT_AFTER_ROWS ||
                usedChart.definition.ydefs.length < ChartLimits.AUTODETECT_MEASURES_LIMIT)
            ) {
              const newYDef: ChartYFieldDefinition = {
                field: key,
                aggregateFunction: 'sum',
              };
              usedChart.definition.ydefs.push(newYDef);
            }
          }
        }
      }
    };

    processColumnType(dateColumns, transform => transform?.startsWith('date:'), 'timeline', 'date:day');
    processColumnType(stringColumns, transform => transform == 'identity', 'bar', 'identity');
  }

  addRow(rawRow: any) {
    const row = normalizeChartRow(rawRow);
    const dateColumns: { [key: string]: ChartDateParsed } = {};
    const numericColumns: { [key: string]: number } = {};
    const numericColumnsForAutodetect: { [key: string]: number } = {};
    const stringColumns: { [key: string]: string } = {};

    for (const [key, value] of Object.entries(row)) {
      const number: number = typeof value == 'string' ? Number(value) : typeof value == 'number' ? value : NaN;
      let availableColumn = this.availableColumnsDict[key];
      if (!availableColumn) {
        availableColumn = {
          field: key,
          dataType: 'none',
        };
        this.availableColumnsDict[key] = availableColumn;
      }

      const keyLower = key.toLowerCase();
      const keyIsId = keyLower.endsWith('_id') || keyLower == 'id' || key.endsWith('Id');

      const parsedDate = tryParseChartDate(value);
      if (parsedDate) {
        dateColumns[key] = parsedDate;
        if (availableColumn.dataType == 'none') {
          availableColumn.dataType = 'date';
        }
        if (availableColumn.dataType != 'date') {
          availableColumn.dataType = 'mixed';
        }
        continue;
      }

      if (!isNaN(number) && isFinite(number)) {
        numericColumns[key] = number;
        if (!keyIsId) {
          numericColumnsForAutodetect[key] = number; // for auto-detecting charts
        }
        if (availableColumn.dataType == 'none') {
          availableColumn.dataType = 'number';
        }
        if (availableColumn.dataType != 'number') {
          availableColumn.dataType = 'mixed';
        }
        continue;
      }

      if (typeof value === 'string' && isNaN(number) && value.length < 100) {
        stringColumns[key] = value;
        if (availableColumn.dataType == 'none') {
          availableColumn.dataType = 'string';
        }
        if (availableColumn.dataType != 'string') {
          availableColumn.dataType = 'mixed';
        }
      }
    }

    // const sortedNumericColumnns = Object.keys(numericColumns).sort();

    if (this.autoDetectCharts) {
      this.runAutoDetectCharts(dateColumns, numericColumnsForAutodetect, stringColumns);
    }

    // apply on all charts with this date column
    for (const chart of this.chartsProcessing) {
      if (chart.errorMessage) {
        continue; // skip charts with errors
      }

      this.applyRawData(chart, row, dateColumns[chart.definition.xdef.field], numericColumns, stringColumns);

      if (Object.keys(chart.buckets).length > ChartLimits.CHART_FILL_LIMIT) {
        chart.errorMessage = `Chart has too many buckets, limit is ${ChartLimits.CHART_FILL_LIMIT}.`;
      }
    }

    for (let i = 0; i < this.chartsProcessing.length; i++) {
      if (this.chartsProcessing[i].errorMessage) {
        continue; // skip charts with errors
      }
      if (this.chartsProcessing[i].definition.chartType != 'timeline') {
        continue; // skip non-timeline charts
      }
      this.chartsProcessing[i] = autoAggregateCompactTimelineChart(this.chartsProcessing[i]);
    }

    this.rowsAdded += 1;
    if (this.rowsAdded == ChartLimits.APPLY_LIMIT_AFTER_ROWS) {
      this.applyLimitsOnCharts();
    }
  }

  applyLimitsOnCharts() {
    const autodetectProcessingCharts = this.chartsProcessing.filter(chart => !chart.isGivenDefinition);
    if (autodetectProcessingCharts.length > ChartLimits.AUTODETECT_CHART_LIMIT) {
      const newAutodetectProcessingCharts = _sortBy(
        this.chartsProcessing.slice(0, ChartLimits.AUTODETECT_CHART_LIMIT),
        chart => -getChartScore(chart)
      );

      for (const chart of autodetectProcessingCharts) {
        chart.definition.ydefs = _sortBy(chart.definition.ydefs, yfield => -getChartYFieldScore(chart, yfield)).slice(
          0,
          ChartLimits.AUTODETECT_MEASURES_LIMIT
        );
      }

      this.chartsProcessing = [
        ...this.chartsProcessing.filter(chart => chart.isGivenDefinition),
        ...newAutodetectProcessingCharts,
      ];
    }
  }

  addRows(...rows: any[]) {
    for (const row of rows) {
      this.addRow(row);
    }
  }

  splitChartsByYDefs() {
    const newCharts: ProcessedChart[] = [];

    for (const chart of this.chartsProcessing) {
      if (chart.isGivenDefinition) {
        newCharts.push(chart);
        continue;
      }
      const yRanges = chart.definition.ydefs.map(ydef => getChartYRange(chart, ydef).max);
      const yRangeByField = _zipObject(
        chart.definition.ydefs.map(ydef => ydef.field),
        yRanges
      );
      let ydefsToAssign = chart.definition.ydefs.map(ydef => ydef.field);
      while (ydefsToAssign.length > 0) {
        const first = ydefsToAssign.shift();
        const additionals = [];
        for (const candidate of ydefsToAssign) {
          if (chartsHaveSimilarRange(yRangeByField[first], yRangeByField[candidate])) {
            additionals.push(candidate);
          }
        }

        const ydefsCurrent = [first, ...additionals];
        const partialChart: ProcessedChart = {
          ...chart,
          definition: {
            ...chart.definition,
            ydefs: ydefsCurrent.map(y => chart.definition.ydefs.find(yd => yd.field === y) as ChartYFieldDefinition),
          },
          buckets: _mapValues(chart.buckets, bucket => _pick(bucket, ydefsCurrent)),
        };

        newCharts.push(partialChart);
        ydefsToAssign = ydefsToAssign.filter(y => !additionals.includes(y));
      }
    }
    this.chartsProcessing = newCharts;
  }

  finalize() {
    this.splitChartsByYDefs();
    this.applyLimitsOnCharts();
    this.availableColumns = Object.values(this.availableColumnsDict);
    for (const chart of this.chartsProcessing) {
      if (chart.errorMessage) {
        this.charts.push({ ...chart, availableColumns: this.availableColumns });
        continue;
      }
      let addedChart: ProcessedChart = chart;
      if (chart.rowsAdded == 0 && !chart.isGivenDefinition) {
        continue; // skip empty charts
      }
      const sortOrder = chart.definition.xdef.sortOrder ?? 'ascKeys';
      if (sortOrder != 'natural') {
        if (sortOrder == 'ascKeys' || sortOrder == 'descKeys') {
          if (chart.definition.chartType == 'timeline' && chart.definition.xdef.transformFunction.startsWith('date:')) {
            addedChart = autoAggregateCompactTimelineChart(addedChart);
            fillChartTimelineBuckets(addedChart);
          }

          if (addedChart.errorMessage) {
            this.charts.push(addedChart);
            continue;
          }
          addedChart.bucketKeysOrdered = _sortBy([...addedChart.bucketKeysSet]);
          if (sortOrder == 'descKeys') {
            addedChart.bucketKeysOrdered.reverse();
          }
        }

        finalizeChartAverages(addedChart);

        if (sortOrder == 'ascValues' || sortOrder == 'descValues') {
          addedChart.bucketKeysOrdered = _sortBy([...addedChart.bucketKeysSet], key =>
            computeChartBucketCardinality(addedChart.buckets[key])
          );
          if (sortOrder == 'descValues') {
            addedChart.bucketKeysOrdered.reverse();
          }
        }
      }

      // natural sort order (idempotent for other orders)
      finalizeChartAverages(addedChart);

      if (!addedChart.isGivenDefinition) {
        addedChart = {
          ...addedChart,
          definition: {
            ...addedChart.definition,
            ydefs: addedChart.definition.ydefs.filter(
              y =>
                !addedChart.invalidYRows[y.field] &&
                addedChart.validYRows[y.field] / addedChart.rowsAdded >= ChartLimits.VALID_VALUE_RATIO_LIMIT
            ),
          },
        };
      }

      if (
        addedChart.definition.trimXCountLimit != null &&
        addedChart.bucketKeysOrdered.length > addedChart.definition.trimXCountLimit
      ) {
        addedChart.bucketKeysOrdered = addedChart.bucketKeysOrdered.slice(0, addedChart.definition.trimXCountLimit);
      }

      if (addedChart) {
        addedChart.availableColumns = this.availableColumns;
        this.charts.push(addedChart);
      }

      this.groupPieOtherBuckets(addedChart);

      addedChart.groups = [...addedChart.groupSet];
      addedChart.bucketKeysSet = undefined;
      addedChart.groupSet = undefined;
      addedChart.averageCounts = undefined;
    }

    this.charts = [
      ...this.charts.filter(x => x.isGivenDefinition),
      ..._sortBy(
        this.charts.filter(x => !x.isGivenDefinition && !x.errorMessage && x.definition.ydefs.length > 0),
        chart => -getChartScore(chart)
      ),
    ];
  }
  groupPieOtherBuckets(chart: ProcessedChart) {
    if (!isPieLikeChartType(chart.definition.chartType)) {
      return; // only for pie charts
    }
    if (chart.definition.groupingField) {
      // each series is one ring, its buckets have keys "group::category" - small slices are not grouped
      return;
    }
    const ratioLimit = chart.definition.pieRatioLimit ?? ChartLimits.PIE_RATIO_LIMIT;
    let countLimit = chart.definition.pieCountLimit ?? ChartLimits.PIE_COUNT_LIMIT;
    if (!countLimit || countLimit < 1 || countLimit > ChartLimits.MAX_PIE_COUNT_LIMIT) {
      countLimit = ChartLimits.MAX_PIE_COUNT_LIMIT; // limit to max pie count
    }
    // if (ratioLimit == 0 && countLimit == 0) {
    //   return; // no grouping if limit is 0
    // }
    const otherBucket: any = {};
    let newBuckets: any = {};

    // values are merged by their aggregate function - AVG is weighted by count of rows, MIN/MAX is not summed
    const aggregateByValueKey: { [valueKey: string]: string } = {};
    for (const ydef of chart.definition.ydefs) {
      aggregateByValueKey[getChartValueKey(ydef, chart.definition.ydefs)] = ydef.aggregateFunction;
    }
    const otherAverageCounts: { [valueKey: string]: number } = {};
    const addToOtherBucket = (bucketKey: string, bucket: any) => {
      for (const field in bucket) {
        const value = bucket[field];
        if (value == null) continue;
        const previous = otherBucket[field];
        switch (aggregateByValueKey[field]) {
          case 'min':
            otherBucket[field] = previous == null ? value : Math.min(previous, value);
            break;
          case 'max':
            otherBucket[field] = previous == null ? value : Math.max(previous, value);
            break;
          case 'avg': {
            const count = chart.averageCounts?.[bucketKey]?.[field] ?? 1;
            const previousCount = otherAverageCounts[field] ?? 0;
            otherBucket[field] = ((previous ?? 0) * previousCount + value * count) / (previousCount + count);
            otherAverageCounts[field] = previousCount + count;
            break;
          }
          default:
            otherBucket[field] = (previous ?? 0) + value;
        }
      }
    };
    const cardSum = _sum(Object.values(chart.buckets).map(bucket => computeChartBucketCardinality(bucket)));

    if (cardSum == 0) {
      return; // no buckets to process
    }

    const smallBucketKeys = new Set(
      Object.keys(chart.buckets).filter(key => computeChartBucketCardinality(chart.buckets[key]) / cardSum < ratioLimit)
    );
    const smallSum = _sum([...smallBucketKeys].map(key => computeChartBucketCardinality(chart.buckets[key])));
    const largestKept = _max(
      Object.keys(chart.buckets)
        .filter(key => !smallBucketKeys.has(key))
        .map(key => computeChartBucketCardinality(chart.buckets[key]))
    );
    // ratio limit is not used, when "Other" would be the largest slice (eg. many slices with similar small values)
    // - count limit keeps the largest slices instead of the meaningless chart with "Other" only
    const useRatioLimit = largestKept != null && smallSum <= largestKept;

    for (const [bucketKey, bucket] of Object.entries(chart.buckets)) {
      if (useRatioLimit && smallBucketKeys.has(bucketKey)) {
        addToOtherBucket(bucketKey, bucket);
      } else {
        newBuckets[bucketKey] = bucket;
      }
    }

    if (Object.keys(newBuckets).length > countLimit) {
      const sortedBucketKeys = _sortBy(
        Object.entries(newBuckets),
        ([, bucket]) => -computeChartBucketCardinality(bucket)
      ).map(([key]) => key);
      const newBuckets2 = {};
      sortedBucketKeys.forEach((key, index) => {
        if (index < countLimit) {
          newBuckets2[key] = newBuckets[key];
        } else {
          addToOtherBucket(key, newBuckets[key]);
        }
      });
      newBuckets = newBuckets2;
    }

    if (Object.keys(otherBucket).length > 0) {
      // data can contain real category "Other" - grouped values are added to it, not overwrite it
      if (newBuckets['Other']) {
        addToOtherBucket('Other', newBuckets['Other']);
      }
      newBuckets['Other'] = otherBucket;
      chart.pieOtherBucketKey = 'Other';
    }
    chart.buckets = newBuckets;
    chart.bucketKeysOrdered = [
      ...chart.bucketKeysOrdered,
      // data can contain real category "Other" - it must not be listed twice
      ...(chart.bucketKeysOrdered.includes('Other') ? [] : ['Other']),
    ].filter(key => key in newBuckets);
  }

  applyRawData(
    chart: ProcessedChart,
    row: any,
    dateParsed: ChartDateParsed,
    numericColumns: { [key: string]: number },
    stringColumns: { [key: string]: string }
  ) {
    if (chart.definition.xdef == null) {
      return;
    }

    if (row[chart.definition.xdef.field] == null) {
      return;
    }

    if (dateParsed == null && chart.definition.xdef.transformFunction.startsWith('date:')) {
      chart.invalidXRows += 1;
      return; // skip if date is invalid
    }

    const [bucketKey, bucketKeyParsed] = computeChartBucketKey(dateParsed, chart, row);
    const bucketGroup = chart.definition.groupingField
      ? runTransformFunction(row[chart.definition.groupingField], chart.definition.groupTransformFunction)
      : null;
    // 0 and false are valid series (eg. status 0/1, boolean flags) - only missing value is skipped
    if (bucketGroup != null && bucketGroup !== '') {
      chart.groupSet.add(bucketGroup);
    }
    if (chart.groupSet.size > ChartLimits.CHART_GROUP_LIMIT) {
      chart.errorMessage =
        `The chart would have more than ${ChartLimits.CHART_GROUP_LIMIT} series. ` +
        'Choose a column with fewer distinct values for series, group it (eg. date by year), or add a filter.';
    }

    // 0 and false are valid categories - only missing value is skipped
    if (bucketKey == null || bucketKey === '') {
      return; // skip if no bucket key
    }

    if (bucketKeyParsed) {
      chart.bucketKeyDateParsed[bucketKey] = bucketKeyParsed;
    }

    if (chart.minX == null || bucketKey < chart.minX) {
      chart.minX = bucketKey;
    }
    if (chart.maxX == null || bucketKey > chart.maxX) {
      chart.maxX = bucketKey;
    }

    const groupedBucketKey = chart.definition.groupingField ? `${bucketGroup ?? ''}::${bucketKey}` : bucketKey;
    if (!chart.buckets[groupedBucketKey]) {
      chart.buckets[groupedBucketKey] = {};
    }

    if (!chart.bucketKeysSet.has(bucketKey)) {
      chart.bucketKeysSet.add(bucketKey);
      if (chart.definition.xdef.sortOrder == 'natural') {
        chart.bucketKeysOrdered.push(bucketKey);
      }
    }

    aggregateChartNumericValuesFromSource(chart, groupedBucketKey, numericColumns, row);
    chart.rowsAdded += 1;
  }
}
