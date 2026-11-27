export type OutreachScope = "community" | "university";
export interface OutreachRecord {
  id: string;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
  [field: string]: string | number | boolean | null;
}
export interface OutreachMetric {
  key: string;
  label: string;
  actual: number;
  target: number;
  percentage: number;
  status: "green" | "amber" | "red";
  previous?: number;
  change?: number;
}
export interface OutreachSetting {
  id: string;
  key: string;
  type: "options" | "metrics" | "automation" | "semantics";
  value: unknown;
  updated_at: string;
}
