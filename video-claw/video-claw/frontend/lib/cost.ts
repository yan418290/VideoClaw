// AI 调用费用（人民币）相关的前端工具函数与类型定义。

export interface CostItem {
  kind: string;
  model: string;
  amount_cny: number;
  units?: number;
  unit_label?: string;
  detail?: string;
}

export interface CostSummary {
  total_cny?: number;
  currency?: string;
  items?: CostItem[];
  by_stage?: Record<string, CostSummary>;
}

export function formatCny(value?: number | null): string {
  if (value === null || value === undefined) return '';
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  if (n <= 0) return '¥0.00';
  if (n < 0.01) return `¥${n.toFixed(4)}`;
  if (n < 1) return `¥${n.toFixed(3)}`;
  return `¥${n.toFixed(2)}`;
}

export function formatCost(cost?: CostSummary | null): string {
  if (!cost) return '';
  return formatCny(Number(cost.total_cny ?? 0));
}
