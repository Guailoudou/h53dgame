import type { Account } from '@lake/shared/online';
import type { TableError, TableSpot, TableSummary, TableVisit } from '@lake/shared/tables';

/** A fixed table served inside the authenticated world connection. */
export interface WorldTable {
  readonly spot: TableSpot;
  changed?: () => void;
  summary(): TableSummary;
  /** Zero-based physical seat index; null when not seated. */
  seatOf(id: string): number | null;
  visit(id: string): TableVisit;
  sit(account: Account): TableError;
  leave(id: string): TableError;
  act(id: string, input: Record<string, unknown>): TableError;
  /** True when the world should retain this visit across a network drop. */
  depart(id: string, forfeits: boolean): boolean;
  resume(id: string): void;
}
