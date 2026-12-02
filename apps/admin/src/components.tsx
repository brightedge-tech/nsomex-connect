import type { ReactNode } from 'react';

export type AdminRow = Record<string, unknown>;
export type Notify = (kind: 'success' | 'error', text: string) => void;

export function value(row: AdminRow, key: string, fallback = ''): string {
  const field = row[key];
  if (typeof field === 'string') return field;
  if (typeof field === 'number' || typeof field === 'boolean') return String(field);
  return fallback;
}

export function numberValue(row: AdminRow, key: string, fallback = 0): number {
  const field = row[key];
  if (typeof field === 'number') return field;
  if (typeof field === 'string' && field.trim() && Number.isFinite(Number(field))) {
    return Number(field);
  }
  return fallback;
}

export function Panel({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <h2>{title}</h2>
          {description && <p className="muted">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="empty-state">{children}</p>;
}

export function StatusPill({ status }: { status: string }) {
  return <span className={`status-pill status-${status.replace(/[^a-z0-9_-]/gi, '-')}`}>{status}</span>;
}

export function DataTable({
  rows,
  columns,
  empty,
  onSelect,
}: {
  rows: AdminRow[];
  columns: Array<{ key: string; label: string; render?: (row: AdminRow) => ReactNode }>;
  empty: string;
  onSelect?: (row: AdminRow) => void;
}) {
  if (rows.length === 0) return <EmptyState>{empty}</EmptyState>;

  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            {columns.map((column) => <th key={column.key}>{column.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr
              key={value(
                row,
                'id',
                value(row, 'provider_id', value(row, 'booking_id', value(row, 'user_id', String(index)))),
              )}
              onClick={onSelect ? () => onSelect(row) : undefined}
              className={onSelect ? 'selectable-row' : undefined}
            >
              {columns.map((column) => (
                <td key={column.key}>
                  {column.render ? column.render(row) : value(row, column.key, '—')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function LoadingLine({ label }: { label: string }) {
  return <div className="loading-line">{label}</div>;
}
