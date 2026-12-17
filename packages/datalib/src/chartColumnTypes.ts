// only in DbGate Premium

import type { ChartAvailableColumn, ChartXTransformFunction } from './chartDefinitions';

export function getChartColumnDataType(sqlDataType: string, engine?: string): ChartAvailableColumn['dataType'] {
  return 'none';
}

export function getChartTransformForColumn(
  dataType: ChartAvailableColumn['dataType'],
  currentTransform: ChartXTransformFunction
): ChartXTransformFunction {
  return currentTransform;
}
