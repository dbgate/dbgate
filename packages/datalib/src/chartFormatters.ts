// only in DbGate Premium

export interface ChartValueFormatterConfig {
  format?: string;
  suffix?: string;
  percent?: boolean;
}

export type ChartFormatterConfig =
  | ({ kind: 'value' } & ChartValueFormatterConfig)
  | { kind: 'axis'; format?: string; percent?: boolean }
  | {
      kind: 'axisTooltip';
      seriesFormats: ChartValueFormatterConfig[];
      totals?: number[];
      totalFormat?: ChartValueFormatterConfig;
      borderColor?: string;
    }
  | { kind: 'pieTooltip'; valueFormat: ChartValueFormatterConfig };

export function createChartFormatter(config: ChartFormatterConfig): (value: any) => string {
  return value => (value == null ? '' : String(value));
}

export const CHART_FORMATTER_CONFIG_PROPERTY = '__chartFormatterConfig';

export function createSerializableChartFormatter(config: ChartFormatterConfig) {
  return createChartFormatter(config);
}

export function serializeChartOption(option: any) {
  return option;
}
