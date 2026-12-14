import { limitTableChartSelect, processTableChartRows } from '../tableChartProcessor';
import { getChartValueKey } from '../chartTools';
import type { ChartDefinition, ChartYFieldDefinition } from '../chartDefinitions';

// rows as returned by the aggregated table chart query
const rows = [
  { __x: 'CZ', v0: { $decimal: '10.5' }, v1: 10.5, v2: 3 },
  { __x: 'SK', v0: 4, v1: 4, v2: 2 },
];

function getSeriesValues(ydefs: ChartYFieldDefinition[]) {
  const definition: ChartDefinition = {
    chartType: 'bar',
    xdef: { field: 'country', transformFunction: 'identity' },
    ydefs,
  };
  const chart = processTableChartRows({ key: 'test', rows }, definition, []);
  // the same way as chart renderer reads values
  return ydefs.map(ydef =>
    chart.bucketKeysOrdered.map(key => chart.buckets[key][getChartValueKey(ydef, chart.definition.ydefs)])
  );
}

describe('Table chart processor', () => {
  test('values aggregated in database are displayed', () => {
    expect(getSeriesValues([{ field: 'amount', aggregateFunction: 'sum' }])).toEqual([[10.5, 4]]);
  });

  test('SUM and AVG of the same column', () => {
    expect(
      getSeriesValues([
        { field: 'amount', aggregateFunction: 'sum' },
        { field: 'amount', aggregateFunction: 'avg' },
      ])
    ).toEqual([
      [10.5, 4],
      [10.5, 4],
    ]);
  });

  test('the same column with the same aggregate added twice is not empty', () => {
    expect(
      getSeriesValues([
        { field: 'amount', aggregateFunction: 'sum' },
        { field: 'amount', aggregateFunction: 'sum' },
        { field: 'amount', aggregateFunction: 'max' },
      ])
    ).toEqual([
      [10.5, 4],
      [10.5, 4],
      [3, 2],
    ]);
  });

  test('count added twice is not empty', () => {
    expect(
      getSeriesValues([
        { field: '__count', aggregateFunction: 'count' },
        { field: '__count', aggregateFunction: 'count' },
      ])
    ).toEqual([
      [10.5, 4],
      [10.5, 4],
    ]);
  });

  test('error of query is passed to chart', () => {
    const chart = processTableChartRows({ key: 'test', errorMessage: 'Too many points' }, null, []);
    expect(chart.errorMessage).toEqual('Too many points');
  });
  test('pie "Other" slice takes minimum and maximum of grouped values', () => {
    const definition: ChartDefinition = {
      chartType: 'pie',
      pieRatioLimit: 0.1,
      pieCountLimit: 10,
      xdef: { field: 'country', transformFunction: 'identity' },
      ydefs: [
        { field: 'amount', aggregateFunction: 'sum' },
        { field: 'amount', aggregateFunction: 'min' },
        { field: 'amount', aggregateFunction: 'max' },
      ],
    };
    const chart = processTableChartRows(
      {
        key: 'test',
        rows: [
          { __x: 'A', v0: 500, v1: 100, v2: 200 },
          { __x: 'B', v0: 400, v1: 100, v2: 200 },
          { __x: 'C', v0: 20, v1: 5, v2: 15 },
          { __x: 'D', v0: 30, v1: 2, v2: 25 },
        ],
      },
      definition,
      []
    );
    expect(chart.bucketKeysOrdered).toEqual(['A', 'B', 'Other']);
    expect(chart.buckets['Other']).toEqual({ 'amount::sum': 50, 'amount::min': 2, 'amount::max': 25 });
  });
  test('weekly timeline fills missing weeks', () => {
    const definition: ChartDefinition = {
      chartType: 'timeline',
      xdef: { field: 'date', transformFunction: 'date:week', sortOrder: 'ascKeys' },
      ydefs: [{ field: 'amount', aggregateFunction: 'sum' }],
    };
    // database truncates dates to Monday
    const chart = processTableChartRows(
      {
        key: 'test',
        rows: [
          { __x: '2024-03-11 00:00:00', v0: 1 },
          { __x: '2024-03-18 00:00:00', v0: 2 },
          { __x: '2024-04-08 00:00:00', v0: 3 },
        ],
      },
      definition,
      []
    );
    expect(chart.errorMessage).toBeUndefined();
    expect(chart.bucketKeysOrdered).toEqual(['2024@11', '2024@12', '2024@13', '2024@14', '2024@15']);
    expect(chart.bucketKeysOrdered.map(key => chart.buckets[key].amount ?? null)).toEqual([1, 2, null, null, 3]);
  });
  test('limit of aggregated select - OFFSET/FETCH or ROW_NUMBER for older servers', () => {
    const x: any = { exprType: 'column', columnName: 'city', source: { alias: 'basetbl' } };
    const select: any = { commandType: 'select', from: { name: { pureName: 'sales' } }, columns: [x], groupBy: [x] };

    const ranged = limitTableChartSelect(select, x, 100, { rangeSelect: true, rowNumberOverPaging: true } as any);
    expect(ranged.range).toEqual({ offset: 0, limit: 100 });
    expect(ranged.orderBy).toEqual([{ ...x, direction: 'ASC' }]);

    const wrapped: any = limitTableChartSelect(select, x, 100, {
      rangeSelect: false,
      rowNumberOverPaging: true,
    } as any);
    expect(wrapped.range).toBeUndefined();
    expect(wrapped.from.subQuery.groupBy).toEqual([x]);
    expect(wrapped.from.subQuery.range).toBeUndefined();
    expect(wrapped.from.subQuery.columns[1]).toEqual({
      exprType: 'rowNumber',
      alias: '_RowNumber',
      orderBy: [{ ...x, direction: 'ASC' }],
    });
    expect(wrapped.where.right).toEqual({ exprType: 'value', value: 100 });
  });
});
