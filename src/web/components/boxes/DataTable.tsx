// A table that came as data.
import type { TableData } from '../../../shared/types';
import { MathText } from '../reading/WikiMarkdown';
import './blocks.css';

export function DataTable({ data: { columns, rows } }: { data: TableData }) {
  return (
    <table className="mx-table">
      <thead>
        <tr>{columns.map((c, i) => <th key={i}><MathText text={c} /></th>)}</tr>
      </thead>
      <tbody>
        {rows.map((row, i) => <tr key={i}>{row.map((v, j) => <td key={j}><MathText text={v} /></td>)}</tr>)}
      </tbody>
    </table>
  );
}
