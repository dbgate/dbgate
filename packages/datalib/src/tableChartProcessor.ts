// only in DbGate Premium

import type { ChartAvailableColumn, ChartDefinition, ProcessedChart } from './chartDefinitions';
import type { SqlDialect } from 'dbgate-types';
import type { Expression, Select } from 'dbgate-sqltree';

export interface TableChartQueryResult {
  key: string;
  rows?: any[];
  errorMessage?: string;
}

export function unwrapTableChartValue(value) {
  return value;
}

export function processTableChartRows(
  result: TableChartQueryResult,
  definition: ChartDefinition,
  availableColumns: ChartAvailableColumn[]
): ProcessedChart {
  return null;
}

export function limitTableChartSelect(
  select: Select,
  orderExpr: Expression,
  limit: number,
  dialect: SqlDialect
): Select {
  return select;
}
