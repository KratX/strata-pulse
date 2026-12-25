"use client";

export interface HistogramBucket {
  label: string;
  le: string;
  count: number;
}

interface LatencyHistogramProps {
  buckets: HistogramBucket[];
  onSelectBucket?: (bucket: HistogramBucket) => void;
}

export function LatencyHistogram({ buckets, onSelectBucket }: LatencyHistogramProps) {
  const max = Math.max(1, ...buckets.map((b) => b.count));
  const total = buckets.reduce((acc, b) => acc + b.count, 0);

  if (total === 0) {
    return (
      <div className="flex h-20 items-center justify-center rounded border border-dashed border-slate-800 text-xs text-slate-500">
        No histogram samples in window
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between text-[11px] text-slate-400">
        <span>Snapshot Latency Distribution (click bucket to inspect logs)</span>
        <span className="font-mono text-slate-500">{total.toLocaleString()} samples</span>
      </div>
      <div className="flex h-16 items-end gap-1">
        {buckets.map((b) => {
          const pct = Math.max(4, Math.round((b.count / max) * 100));
          const isTail = b.le === "1" || b.le === "2.5" || b.le === "5" || b.le === "+Inf";
          return (
            <button
              key={b.le}
              type="button"
              onClick={() => onSelectBucket?.(b)}
              title={`${b.label}: ${b.count.toLocaleString()} requests`}
              className="group flex flex-1 flex-col items-center gap-1 focus:outline-none focus:ring-1 focus:ring-sky-400"
            >
              <div className="flex h-12 w-full items-end">
                <div
                  className={`w-full rounded-t transition-[height,background-color] duration-300 ease-out ${
                    isTail
                      ? "bg-amber-400/70 group-hover:bg-amber-300"
                      : "bg-sky-500/70 group-hover:bg-sky-400"
                  }`}
                  style={{ height: `${b.count === 0 ? 3 : pct}%` }}
                />
              </div>
              <span className="font-mono text-[10px] text-slate-500 group-hover:text-slate-200">
                {b.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
