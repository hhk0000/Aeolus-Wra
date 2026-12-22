import { useEffect, useState } from "react";
import { api, type Dataset, type Run } from "./api";

// Gallery previews share the analysis end date without replacing the configured run.
export function useReferenceWindow(source?: Run, dataset?: Dataset) {
  const [choices, setChoices] = useState<Record<string, number>>({});
  const [cache, setCache] = useState<Record<string, Run>>({});
  const [failure, setFailure] = useState<{ key: string; message: string }>();
  const summary = source?.outputs["reference-years"]?.summary;
  const means = (summary?.means ?? []) as { years: number }[];
  const initial =
    means.find((m) => m.years === 30)?.years ?? means[0]?.years ?? 1;
  const years = source ? (choices[source.id] ?? initial) : initial;
  const key = source?.id + "/" + years;
  const original =
    source?.config.direction_period !== "concurrent" &&
    means.length === 1 &&
    means[0].years === years;
  const run = original ? source : cache[key];
  const available = new Set(means.map((m) => m.years));
  if (dataset && summary?.start) {
    const start = new Date(String(summary.start));
    const first = Date.parse(dataset.start);
    for (let n = 1; n <= 100; n++) {
      const lower = new Date(start);
      lower.setUTCFullYear(start.getUTCFullYear() + 1 - n);
      if (lower.getTime() < first) break;
      available.add(n);
    }
  }
  useEffect(() => {
    if (!source || run || !means.length) return;
    const controller = new AbortController();
    api<Run>(
      "/long-term",
      { ...source.config, windows: [years], direction_period: "baseline" },
      controller.signal,
    )
      .then((result) => {
        if (!controller.signal.aborted)
          setCache((prev) => ({ ...prev, [key]: result }));
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setFailure({ key, message: String(error) });
      });
    return () => controller.abort();
  }, [source, run, key, years, means.length]);
  const height = (id: unknown) =>
    dataset?.channels.find((c) => c.id === id)?.height;
  const speed = height(source?.config.speed_channel);
  const direction = height(source?.config.direction_channel);
  const label =
    direction === speed || direction == null
      ? speed == null
        ? ""
        : "中尺度高度 " + speed + " m"
      : "风向 " + direction + " m · 风速 " + speed + " m";
  return {
    run: means.length ? run : source,
    years,
    label,
    options: [...available].sort((a, b) => b - a),
    error: !run && failure?.key === key ? failure.message : undefined,
    select: (value: number) => {
      if (value !== years) setFailure(undefined);
      if (source) setChoices((prev) => ({ ...prev, [source.id]: value }));
    },
  };
}
