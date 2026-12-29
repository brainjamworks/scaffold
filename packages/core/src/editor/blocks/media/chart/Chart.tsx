import { useId, useMemo, useState } from "react";

import type { ChartBlockData } from "@/schemas/shared";
import { CourseButton } from "@/ui/components/course/CourseActions/CourseActions";

import { compileChart } from "./chart-compiler";
import { ChartRenderer } from "./chart-renderer";
import { getChartTypeDefinition } from "./chart-types";

import "./chart.css";

export interface ChartProps {
  chart: ChartBlockData | null;
  showCaption?: boolean;
}

export function Chart({ chart, showCaption }: ChartProps) {
  const dataRegionId = useId();
  const [showData, setShowData] = useState(false);
  const compiled = useMemo(() => (chart ? compileChart(chart) : null), [chart]);
  const fallbackName = chart ? `${getChartTypeDefinition(chart.chartType).label} chart` : "Chart";
  const accessibleName = chart
    ? chart.caption.trim() || chart.title?.trim() || fallbackName
    : fallbackName;

  return (
    <figure className="sc-course-chart__figure">
      {compiled ? (
        <div className="sc-course-chart__content">
          <CourseButton
            type="button"
            emphasis="outlined"
            aria-expanded={showData}
            aria-controls={dataRegionId}
            onClick={() => setShowData((current) => !current)}
          >
            {showData ? "Hide data" : "Show data"}
          </CourseButton>
          <div className="sc-course-chart__plot">
            <div
              id={dataRegionId}
              hidden={!showData}
              className="sc-course-chart__data"
              role="region"
              aria-label={`${accessibleName} data`}
              tabIndex={0}
            >
              <ChartDataTable accessibleName={accessibleName} table={compiled.table} />
              {compiled.table.rows.length === 0 && <p>No data to display.</p>}
            </div>
            <ChartRenderer
              option={compiled.option}
              ariaLabel={accessibleName}
              chartType={chart?.chartType}
              hideVisual={showData}
            />
          </div>
        </div>
      ) : (
        <p role="status" className="sc-course-chart__error">
          Chart data is unavailable.
        </p>
      )}
      {showCaption && chart?.caption && chart.caption !== chart.title && (
        <figcaption className="sc-course-chart__caption">{chart.caption}</figcaption>
      )}
    </figure>
  );
}

interface ChartDataTableProps {
  accessibleName: string;
  table: ReturnType<typeof compileChart>["table"];
}

function ChartDataTable({ accessibleName, table }: ChartDataTableProps) {
  return (
    <table aria-label={`${accessibleName} data table`}>
      <thead>
        <tr>
          {table.columns.map((column) => (
            <th key={column.id} scope="col">
              {column.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {table.rows.map((row) => (
          <tr key={row.id}>
            {table.columns.map((column) => (
              <td key={column.id}>{row.cells[column.id] ?? ""}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
