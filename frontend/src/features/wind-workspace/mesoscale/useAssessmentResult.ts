import { useEffect, useState } from "react";
import { api } from "../api";
import {
  REQUIRED_CALCULATION_VERSION,
  type Result,
  type Template,
} from "./assessmentModel";

export function useAssessmentResult({
  page,
  viewHistory,
  runId,
  lastRunId,
  setError,
}: {
  page: number;
  viewHistory: boolean;
  runId?: string;
  lastRunId?: string;
  setError: (error: string) => void;
}) {
  const [savedResult, setResult] = useState<Result>();
  const [template, setTemplate] = useState<Template>();
  const [resultError, setResultError] = useState("");
  const [runMeta, setRunMeta] = useState<{
    id: string;
    version: number;
  } | null>(null);
  const visibleRunId =
    runId ?? (page === 2 && viewHistory ? lastRunId : undefined);
  useEffect(() => {
    if ((page !== 2 && page !== 3) || !visibleRunId) return;
    const controller = new AbortController();
    const runId = visibleRunId;
    void api<Result>(
      "/reports/assessment/runs/" + runId,
      undefined,
      controller.signal,
    )
      .then((saved) => {
        if (controller.signal.aborted) return;
        const version = saved.calculation_version ?? 0;
        setRunMeta({ id: runId, version });
        if (
          version < REQUIRED_CALCULATION_VERSION &&
          !(page === 2 && viewHistory)
        ) {
          setResult(undefined);
          setResultError(
            "当前成果为旧版计算结果，请返回「风资源分析」重新计算后再查看或导出。",
          );
          return;
        }
        setResultError("");
        setResult(saved);
      })
      .catch((cause: Error) => {
        if (!controller.signal.aborted) setResultError(cause.message);
      });
    return () => controller.abort();
  }, [page, viewHistory, visibleRunId]);

  useEffect(() => {
    if (page !== 3) return;
    const controller = new AbortController();
    void api<Template[]>("/reports/templates", undefined, controller.signal)
      .then((list) => setTemplate(list.find((item) => item.id === "mesoscale")))
      .catch((cause: Error) => {
        if (!controller.signal.aborted) setError(cause.message);
      });
    return () => controller.abort();
  }, [page, setError]);

  const runVersion =
    visibleRunId && runMeta?.id === visibleRunId ? runMeta.version : null;
  const runOutdated =
    !!visibleRunId &&
    runVersion !== null &&
    runVersion < REQUIRED_CALCULATION_VERSION;
  const templateUrl =
    template &&
    "/api/v1/reports/templates/" + template.id + "/" + template.version;

  return {
    savedResult,
    setResult,
    resultError,
    setResultError,
    runMeta,
    visibleRunId,
    runVersion,
    runOutdated,
    template,
    templateUrl,
  };
}
