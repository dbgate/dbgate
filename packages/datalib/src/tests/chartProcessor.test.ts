import exp from 'constants';
import _ from 'lodash';
import { ChartProcessor } from '../chartProcessor';
import { getChartDebugPrint } from '../chartTools';

const DS1 = [
  {
    timestamp: '2023-10-01T12:00:00Z',
    value: 42.5,
    category: 'B',
    related_id: 12,
  },
  {
    timestamp: '2023-10-02T10:05:00Z',
    value: 12,
    category: 'A',
    related_id: 13,
  },
  {
    timestamp: '2023-10-03T07:10:00Z',
    value: 57,
    category: 'A',
    related_id: 5,
  },
  {
    timestamp: '2024-08-03T07:10:00Z',
    value: 33,
    category: 'B',
    related_id: 22,
  },
];

const DS2 = [
  {
    ts1: '2023-10-01T12:00:00Z',
    ts2: '2024-10-01T12:00:00Z',
    dummy1: 1,
    dummy2: 1,
    dummy3: 1,
    dummy4: 1,
    dummy5: 1,
    dummy6: 1,
    dummy7: 1,
    dummy8: 1,
    dummy9: 1,
    dummy10: 1,
    price1: '11',
    price2: '22',
  },
  {
    ts1: '2023-10-02T10:05:00Z',
    ts2: '2024-10-02T10:05:00Z',
    price1: '12',
    price2: '23',
  },
  {
    ts1: '2023-10-03T07:10:00Z',
    ts2: '2024-10-03T07:10:00Z',
    price1: '22',
    price2: '24',
  },
  {
    ts1: '2023-11-04T12:00:00Z',
    ts2: '2024-11-04T12:00:00Z',
    price1: 1,
    price2: 2,
  },
];

const DS3 = [
  {
    timestamp: '2023-10-01T12:00:00Z',
    value: 42.5,
    bitval: true,
  },
  {
    timestamp: '2023-10-02T10:05:00Z',
    value: 12,
    bitval: false,
  },
  {
    timestamp: '2023-10-03T07:10:00Z',
    value: 57,
    bitval: null,
  },
];

const DS4 = [
  {
    object_id: 710293590,
    ObjectName: 'Journal',
    Total_Reserved_kb: '68696',
    RowsCount: '405452',
  },
  {
    object_id: 182291709,
    ObjectName: 'Employee',
    Total_Reserved_kb: '732008',
    RowsCount: '1980067',
  },
  {
    object_id: 23432525,
    ObjectName: 'User',
    Total_Reserved_kb: '325352',
    RowsCount: '2233',
  },
  {
    object_id: 4985159,
    ObjectName: 'Project',
    Total_Reserved_kb: '293523',
    RowsCount: '1122',
  },
];

describe('Chart processor', () => {
  test('Simple by day test, autodetected', () => {
    const processor = new ChartProcessor();
    processor.addRows(...DS1.slice(0, 3));
    processor.finalize();
    // console.log(getChartDebugPrint(processor.charts[0]));
    expect(processor.charts.length).toEqual(6);
    const chart1 = processor.charts.find(x => !x.definition.groupingField && x.definition.xdef.field === 'timestamp');
    expect(chart1.definition.xdef.transformFunction).toEqual('date:day');
    expect(chart1.definition.ydefs).toEqual([
      expect.objectContaining({
        field: 'value',
      }),
    ]);
    expect(chart1.bucketKeysOrdered).toEqual(['2023-10-01', '2023-10-02', '2023-10-03']);

    const chart2 = processor.charts.find(x => x.definition.groupingField && x.definition.xdef.field === 'timestamp');
    expect(chart2.definition.xdef.transformFunction).toEqual('date:day');
    expect(chart2.bucketKeysOrdered).toEqual(['2023-10-01', '2023-10-02', '2023-10-03']);
    expect(chart2.definition.groupingField).toEqual('category');

    const chart3 = processor.charts.find(x => x.definition.xdef.field === 'category');
    expect(chart3.bucketKeysOrdered).toEqual(['A', 'B']);
    expect(chart3.definition.groupingField).toBeUndefined();

    const countCharts = processor.charts.filter(
      x => x.definition.ydefs.length == 1 && x.definition.ydefs[0].field == '__count'
    );
    expect(countCharts.length).toEqual(3);
  });
  test('By month grouped, autedetected', () => {
    const processor = new ChartProcessor();
    processor.addRows(...DS1.slice(0, 4));
    processor.finalize();
    expect(processor.charts.length).toEqual(6);
    const chart = processor.charts.find(
      x =>
        !x.definition.groupingField &&
        x.definition.xdef.field === 'timestamp' &&
        !x.definition.ydefs.find(y => y.field === '__count')
    );
    expect(chart.definition.xdef.transformFunction).toEqual('date:month');
    expect(chart.bucketKeysOrdered).toEqual([
      '2023-10',
      '2023-11',
      '2023-12',
      '2024-01',
      '2024-02',
      '2024-03',
      '2024-04',
      '2024-05',
      '2024-06',
      '2024-07',
      '2024-08',
    ]);
  });
  test('Detect columns', () => {
    const processor = new ChartProcessor();
    processor.autoDetectCharts = false;
    processor.addRows(...DS1);
    processor.finalize();
    expect(processor.charts.length).toEqual(0);
    expect(processor.availableColumns).toEqual([
      expect.objectContaining({
        field: 'timestamp',
      }),
      expect.objectContaining({
        field: 'value',
      }),
      expect.objectContaining({
        field: 'category',
      }),
      expect.objectContaining({
        field: 'related_id',
      }),
    ]);
  });
  test('Explicit definition', () => {
    const processor = new ChartProcessor([
      {
        chartType: 'pie',
        xdef: {
          field: 'category',
          transformFunction: 'identity',
          sortOrder: 'natural',
        },
        ydefs: [
          {
            field: 'related_id',
            aggregateFunction: 'sum',
          },
        ],
      },
    ]);
    processor.addRows(...DS1);
    processor.finalize();
    expect(processor.charts.length).toEqual(1);
    const chart = processor.charts[0];
    expect(chart.definition.xdef.transformFunction).toEqual('identity');
    expect(chart.bucketKeysOrdered).toEqual(['B', 'A']);
    expect(chart.buckets).toEqual({
      B: { related_id: 34 },
      A: { related_id: 18 },
    });
  });

  test('Two data sets with different date columns', () => {
    const processor = new ChartProcessor();
    processor.addRows(...DS2);
    processor.finalize();
    expect(processor.charts.length).toEqual(4);
    expect(processor.charts[0].definition).toEqual(
      expect.objectContaining({
        xdef: expect.objectContaining({
          field: 'ts1',
          transformFunction: 'date:day',
        }),
        ydefs: [
          expect.objectContaining({
            field: 'price1',
            aggregateFunction: 'sum',
          }),
          expect.objectContaining({
            field: 'price2',
            aggregateFunction: 'sum',
          }),
        ],
      })
    );
    expect(processor.charts[1].definition).toEqual(
      expect.objectContaining({
        xdef: expect.objectContaining({
          field: 'ts2',
          transformFunction: 'date:day',
        }),
        ydefs: [
          expect.objectContaining({
            field: 'price1',
            aggregateFunction: 'sum',
          }),
          expect.objectContaining({
            field: 'price2',
            aggregateFunction: 'sum',
          }),
        ],
      })
    );
  });

  test('Exclude boolean fields in autodetected', () => {
    const processor = new ChartProcessor();
    processor.addRows(...DS3);
    processor.finalize();
    expect(processor.charts.length).toEqual(2);
    const chart = processor.charts.find(x => !x.definition.ydefs.find(y => y.field === '__count'));
    expect(chart.definition.xdef.transformFunction).toEqual('date:day');
    expect(chart.definition.ydefs).toEqual([
      expect.objectContaining({
        field: 'value',
      }),
    ]);
  });

  test('Added field manual from GUI', () => {
    const processor = new ChartProcessor([
      {
        chartType: 'bar',
        xdef: {
          field: 'object_id',
          transformFunction: 'identity',
        },
        ydefs: [
          {
            field: 'object_id',
            aggregateFunction: 'sum',
          },
        ],
      },
    ]);
    processor.addRows(...DS4);
    processor.finalize();
    expect(processor.charts.length).toEqual(1);
    const chart = processor.charts[0];
    expect(chart.definition.xdef.transformFunction).toEqual('identity');
    expect(chart.definition.ydefs).toEqual([
      expect.objectContaining({
        field: 'object_id',
        aggregateFunction: 'sum',
      }),
    ]);
  });

  const PieMainTestData = [
    ['natural', ['Journal', 'Employee', 'User', 'Project']],
    ['ascKeys', ['Employee', 'Journal', 'Project', 'User']],
    ['descKeys', ['User', 'Project', 'Journal', 'Employee']],
    ['ascValues', ['Project', 'User', 'Journal', 'Employee']],
    ['descValues', ['Employee', 'Journal', 'User', 'Project']],
  ];

  test.each(PieMainTestData)('Pie chart - used space for DB objects (%s)', (sortOrder, expectedOrder) => {
    const processor = new ChartProcessor([
      {
        chartType: 'bar',
        xdef: {
          field: 'ObjectName',
          transformFunction: 'identity',
          sortOrder: sortOrder as any,
        },
        ydefs: [
          {
            field: 'RowsCount',
            aggregateFunction: 'sum',
          },
        ],
      },
    ]);
    processor.addRows(...DS4);
    processor.finalize();
    expect(processor.charts.length).toEqual(1);
    const chart = processor.charts[0];
    expect(chart.bucketKeysOrdered).toEqual(expectedOrder);
    expect(chart.buckets).toEqual({
      Employee: { RowsCount: 1980067 },
      Journal: { RowsCount: 405452 },
      Project: { RowsCount: 1122 },
      User: { RowsCount: 2233 },
    });
  });

  const PieOtherTestData = [
    [
      'ratio',
      0.1,
      5,
      ['Employee', 'Journal', 'Other'],
      {
        Employee: { RowsCount: 1980067 },
        Journal: { RowsCount: 405452 },
        Other: { RowsCount: 3355 },
      },
    ],
    [
      'count',
      0,
      1,
      ['Employee', 'Other'],
      {
        Employee: { RowsCount: 1980067 },
        Other: { RowsCount: 408807 },
      },
    ],
  ];

  function processPieChart(rows: any[], pieRatioLimit?: number, pieCountLimit?: number) {
    const processor = new ChartProcessor([
      {
        chartType: 'pie',
        pieRatioLimit,
        pieCountLimit,
        xdef: { field: 'country', transformFunction: 'identity' },
        ydefs: [{ field: 'amount', aggregateFunction: 'sum' }],
      },
    ]);
    processor.addRows(...rows);
    processor.finalize();
    return processor.charts[0];
  }

  test('the same value added twice is not counted twice', () => {
    const processor = new ChartProcessor([
      {
        chartType: 'bar',
        xdef: { field: 'country', transformFunction: 'identity' },
        ydefs: [
          { field: 'amount', aggregateFunction: 'sum' },
          { field: 'amount', aggregateFunction: 'sum' },
          { field: 'amount', aggregateFunction: 'avg' },
          { field: '__count', aggregateFunction: 'count' },
          { field: '__count', aggregateFunction: 'count' },
        ],
      },
    ]);
    processor.addRows({ country: 'CZ', amount: 10 }, { country: 'CZ', amount: 20 }, { country: 'SK', amount: 5 });
    processor.finalize();
    const chart = processor.charts[0];
    expect(chart.buckets['CZ']).toEqual({ 'amount::sum': 30, 'amount::avg': 15, '__count::count': 2 });
    expect(chart.buckets['SK']).toEqual({ 'amount::sum': 5, 'amount::avg': 5, '__count::count': 1 });
  });

  test('Pie with many small slices does not show only "Other"', () => {
    // 40 countries, each about 2.5 % - all would be below the default 5 % ratio limit
    const rows = Array.from({ length: 40 }, (_, i) => ({ country: `C${i + 1}`, amount: 100 + i }));
    const chart = processPieChart(rows);
    // the largest slices by count limit (default 10) are kept
    expect(chart.bucketKeysOrdered).toEqual([
      ...['C31', 'C32', 'C33', 'C34', 'C35', 'C36', 'C37', 'C38', 'C39', 'C40'],
      'Other',
    ]);
    expect(chart.buckets['C40']).toEqual({ amount: 139 });
    expect(chart.pieOtherBucketKey).toEqual('Other');
    expect(chart.buckets['Other']).toEqual({ amount: _.sum(_.range(100, 130)) });
  });

  test('Pie - ratio limit is not used, when "Other" would be the largest slice', () => {
    // one country has 6 %, other ones are below 5 % - "Other" would have 94 %
    const rows = [
      { country: 'Big', amount: 60 },
      ...Array.from({ length: 40 }, (_, i) => ({ country: `C${i + 1}`, amount: 23.5 })),
    ];
    const chart = processPieChart(rows, 0.05, 5);
    expect(chart.bucketKeysOrdered.length).toEqual(6);
    expect(chart.bucketKeysOrdered[0]).toEqual('Big');
    expect(chart.bucketKeysOrdered[5]).toEqual('Other');
    expect(chart.buckets['Other']).toEqual({ amount: 36 * 23.5 });
  });

  test('Pie - small slices are grouped into "Other" smaller than the largest slice', () => {
    const rows = [
      { country: 'A', amount: 500 },
      { country: 'B', amount: 400 },
      { country: 'C', amount: 30 },
      { country: 'D', amount: 20 },
      { country: 'E', amount: 50 },
    ];
    const chart = processPieChart(rows, 0.1, 10);
    expect(chart.bucketKeysOrdered).toEqual(['A', 'B', 'Other']);
    expect(chart.buckets['Other']).toEqual({ amount: 100 });
  });

  test('Pie without grouped values has no "Other" slice', () => {
    const chart = processPieChart([
      { country: 'A', amount: 500 },
      { country: 'Other', amount: 400 },
    ]);
    // real category named "Other" is not the slice of grouped values
    expect(chart.bucketKeysOrdered).toEqual(['A', 'Other']);
    expect(chart.pieOtherBucketKey).toBeUndefined();
  });

  test('Pie - grouped values are added to real category "Other"', () => {
    const rows = [
      { country: 'A', amount: 500 },
      { country: 'Other', amount: 400 },
      { country: 'C', amount: 30 },
      { country: 'D', amount: 20 },
    ];
    const chart = processPieChart(rows, 0.1, 10);
    expect(chart.bucketKeysOrdered).toEqual(['A', 'Other']);
    expect(chart.buckets['Other']).toEqual({ amount: 450 });
    expect(chart.pieOtherBucketKey).toEqual('Other');
  });

  test('Pie "Other" merges values by aggregate function', () => {
    const processor = new ChartProcessor([
      {
        chartType: 'pie',
        pieRatioLimit: 0.1,
        pieCountLimit: 10,
        xdef: { field: 'country', transformFunction: 'identity' },
        ydefs: [
          { field: 'amount', aggregateFunction: 'sum' },
          { field: 'amount', aggregateFunction: 'avg' },
          { field: 'amount', aggregateFunction: 'min' },
          { field: 'amount', aggregateFunction: 'max' },
        ],
      },
    ]);
    processor.addRows(
      ..._.range(5).map(() => ({ country: 'A', amount: 100 })),
      ..._.range(4).map(() => ({ country: 'B', amount: 100 })),
      { country: 'C', amount: 10 },
      ..._.range(3).map(() => ({ country: 'D', amount: 20 }))
    );
    processor.finalize();
    const chart = processor.charts[0];
    expect(chart.bucketKeysOrdered).toEqual(['A', 'B', 'Other']);
    // average is weighted by count of rows: (10 * 1 + 20 * 3) / 4
    expect(chart.buckets['Other']).toEqual({
      'amount::sum': 70,
      'amount::avg': 17.5,
      'amount::min': 10,
      'amount::max': 20,
    });
    expect(chart.averageCounts).toBeUndefined();
  });

  test('Pie with series displays all categories', () => {
    const processor = new ChartProcessor([
      {
        chartType: 'pie',
        groupingField: 'g',
        xdef: { field: 'x', transformFunction: 'identity' },
        ydefs: [{ field: 'v', aggregateFunction: 'sum' }],
      },
    ]);
    processor.addRows({ x: 'A', g: '1', v: 5 }, { x: 'B', g: '1', v: 3 }, { x: 'A', g: '2', v: 4 });
    processor.finalize();
    const chart = processor.charts[0];
    expect(chart.bucketKeysOrdered).toEqual(['A', 'B']);
    expect(chart.groups).toEqual(['1', '2']);
    expect(chart.buckets).toEqual({ '1::A': { v: 5 }, '1::B': { v: 3 }, '2::A': { v: 4 } });
  });

  test('weekly timeline - week at the end of year belongs to the next year', () => {
    const processor = new ChartProcessor([
      {
        chartType: 'timeline',
        xdef: { field: 'date', transformFunction: 'date:week', sortOrder: 'ascKeys' },
        ydefs: [{ field: 'amount', aggregateFunction: 'sum' }],
      },
    ]);
    processor.addRows(
      { date: '2024-01-02', amount: 1 },
      { date: '2024-12-24', amount: 2 },
      { date: '2024-12-31', amount: 3 },
      { date: '2025-01-08', amount: 4 }
    );
    processor.finalize();
    const chart = processor.charts[0];
    expect(chart.errorMessage).toBeUndefined();
    // weeks start on Sunday - 2024-12-31 is in week 1 of 2025 (not in week 1 of 2024 with 2024-01-02)
    expect(chart.buckets['2024@01']).toEqual({ amount: 1 });
    expect(chart.buckets['2024@52']).toEqual({ amount: 2 });
    expect(chart.buckets['2025@01']).toEqual({ amount: 3 });
    expect(chart.buckets['2025@02']).toEqual({ amount: 4 });
    expect(chart.bucketKeysOrdered.length).toEqual(54);
    expect(chart.bucketKeysOrdered.slice(-3)).toEqual(['2024@52', '2025@01', '2025@02']);
  });

  test.each(PieOtherTestData)(
    'Pie limit test - %s',
    (_description, pieRatioLimit, pieCountLimit, expectedOrder, expectedBuckets) => {
      const processor = new ChartProcessor([
        {
          chartType: 'pie',
          pieRatioLimit: pieRatioLimit as number,
          pieCountLimit: pieCountLimit as number,
          xdef: {
            field: 'ObjectName',
            transformFunction: 'identity',
          },
          ydefs: [
            {
              field: 'RowsCount',
              aggregateFunction: 'sum',
            },
          ],
        },
      ]);
      processor.addRows(...DS4);
      processor.finalize();
      expect(processor.charts.length).toEqual(1);
      const chart = processor.charts[0];
      expect(chart.bucketKeysOrdered).toEqual(expectedOrder);
      expect(chart.buckets).toEqual(expectedBuckets);
    }
  );

  test('Incorrect chart definition', () => {
    const processor = new ChartProcessor([
      {
        chartType: 'bar',
        xdef: {
          field: 'category',
          transformFunction: 'date:day',
        },
        ydefs: [],
      },
    ]);
    processor.addRows(...DS1.slice(0, 3));
    processor.finalize();

    expect(processor.charts.length).toEqual(1);
    const chart = processor.charts[0];
    expect(chart.definition.xdef.transformFunction).toEqual('date:day');

    // console.log(getChartDebugPrint(processor.charts[0]));

    // expect(chart.definition.xdef.transformFunction).toEqual('date:day');
    // expect(chart.definition.ydefs).toEqual([
    //   expect.objectContaining({
    //     field: 'value',
    //   }),
    // ]);
    // expect(chart.bucketKeysOrdered).toEqual(['2023-10-01', '2023-10-02', '2023-10-03']);
  });

  test('PostgreSQL numeric values ($decimal) are summed', () => {
    const processor = new ChartProcessor([
      {
        chartType: 'bar',
        xdef: {
          field: 'invoice_date',
          transformFunction: 'date:year',
        },
        ydefs: [
          {
            field: 'total',
            aggregateFunction: 'sum',
          },
        ],
        groupingField: 'billing_country',
      },
    ]);
    processor.addRows(
      { invoice_date: '2021-01-01T00:00:00.000Z', total: { $decimal: '1.98' }, billing_country: 'USA' },
      { invoice_date: '2021-02-01T00:00:00.000Z', total: { $decimal: '3.96' }, billing_country: 'USA' },
      { invoice_date: '2022-02-01T00:00:00.000Z', total: { $decimal: '5.94' }, billing_country: 'Canada' },
      { invoice_date: '2022-03-01T00:00:00.000Z', total: { $bigint: '10' }, billing_country: 'Canada' }
    );
    processor.finalize();
    expect(processor.charts.length).toEqual(1);
    const chart = processor.charts[0];
    expect(chart.availableColumns.find(x => x.field == 'total')?.dataType).toEqual('number');
    expect(chart.groups.sort()).toEqual(['Canada', 'USA']);
    expect(chart.buckets['USA::2021'].total).toBeCloseTo(5.94);
    expect(chart.buckets['Canada::2022'].total).toBeCloseTo(15.94);
  });

  test('SUM and AVG of the same column do not overwrite each other', () => {
    const processor = new ChartProcessor([
      {
        chartType: 'bar',
        xdef: { field: 'country', transformFunction: 'identity' },
        ydefs: [
          { field: 'total', aggregateFunction: 'sum' },
          { field: 'total', aggregateFunction: 'avg' },
          { field: 'total', aggregateFunction: 'max' },
        ],
      },
    ]);
    processor.addRows(
      { country: 'USA', total: 10 },
      { country: 'USA', total: 20 },
      { country: 'USA', total: 60 },
      { country: 'Canada', total: 5 }
    );
    processor.finalize();
    const chart = processor.charts[0];
    expect(chart.buckets['USA']).toEqual({ 'total::sum': 90, 'total::avg': 30, 'total::max': 60 });
    expect(chart.buckets['Canada']).toEqual({ 'total::sum': 5, 'total::avg': 5, 'total::max': 5 });
  });

  test('AVG is a number, also when sorted by values', () => {
    const processor = new ChartProcessor([
      {
        chartType: 'bar',
        xdef: { field: 'country', transformFunction: 'identity', sortOrder: 'descValues' },
        ydefs: [{ field: 'total', aggregateFunction: 'avg' }],
      },
    ]);
    processor.addRows(
      { country: 'USA', total: 10 },
      { country: 'USA', total: 30 },
      { country: 'Canada', total: 50 },
      { country: 'France', total: 1 }
    );
    processor.finalize();
    const chart = processor.charts[0];
    expect(chart.buckets['USA'].total).toEqual(20);
    expect(chart.buckets['Canada'].total).toEqual(50);
    expect(chart.bucketKeysOrdered).toEqual(['Canada', 'USA', 'France']);
  });

  test('Too many series - error message with advice', () => {
    const processor = new ChartProcessor([
      {
        chartType: 'bar',
        xdef: { field: 'x', transformFunction: 'identity' },
        ydefs: [{ field: 'v', aggregateFunction: 'sum' }],
        groupingField: 'g',
      },
    ]);
    for (let i = 0; i < 40; i++) {
      processor.addRow({ x: 'a', g: `group${i}`, v: 1 });
    }
    processor.finalize();
    expect(processor.charts[0].errorMessage).toContain('more than 32 series');
  });

  test('0 and false are valid categories on X axis', () => {
    const processor = new ChartProcessor([
      {
        chartType: 'bar',
        xdef: { field: 'status', transformFunction: 'identity' },
        ydefs: [{ field: 'amount', aggregateFunction: 'sum' }],
      },
      {
        chartType: 'bar',
        xdef: { field: 'active', transformFunction: 'identity' },
        ydefs: [{ field: 'amount', aggregateFunction: 'sum' }],
      },
    ]);
    processor.addRows(
      { status: 0, active: false, amount: 10 },
      { status: 1, active: true, amount: 20 },
      { status: 0, active: false, amount: 5 }
    );
    processor.finalize();
    const [byStatus, byActive] = processor.charts;
    expect(byStatus.bucketKeysOrdered).toEqual([0, 1]);
    expect(byStatus.buckets[0].amount).toEqual(15);
    expect(byActive.bucketKeysOrdered).toContain(false);
    expect(byActive.buckets['false'].amount).toEqual(15);
  });

  test('0 and false are valid series', () => {
    const processor = new ChartProcessor([
      {
        chartType: 'bar',
        xdef: { field: 'country', transformFunction: 'identity' },
        ydefs: [{ field: 'amount', aggregateFunction: 'sum' }],
        groupingField: 'status',
      },
    ]);
    processor.addRows(
      { country: 'USA', status: 0, amount: 10 },
      { country: 'USA', status: 1, amount: 20 },
      { country: 'Canada', status: 0, amount: 5 }
    );
    processor.finalize();
    const chart = processor.charts[0];
    expect(chart.groups.map(String).sort()).toEqual(['0', '1']);
    expect(chart.buckets['0::USA'].amount).toEqual(10);
    expect(chart.buckets['0::Canada'].amount).toEqual(5);
  });

  test('numeric categories are sorted as numbers', () => {
    const processor = new ChartProcessor([
      {
        chartType: 'bar',
        xdef: { field: 'rating', transformFunction: 'identity', sortOrder: 'ascKeys' },
        ydefs: [{ field: 'amount', aggregateFunction: 'sum' }],
      },
    ]);
    processor.addRows(
      { rating: 10, amount: 1 },
      { rating: 2, amount: 1 },
      { rating: 0, amount: 1 },
      { rating: 100, amount: 1 }
    );
    processor.finalize();
    expect(processor.charts[0].bucketKeysOrdered).toEqual([0, 2, 10, 100]);
  });
});
