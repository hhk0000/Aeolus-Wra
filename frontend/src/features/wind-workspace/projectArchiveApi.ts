export type ArchivedProjectStatus = "active" | "archived";

export type ArchivedFileSlot = {
  id: string;
  name: string;
  kind?: string;
  updated_at?: string;
};

export type ArchivedReportSummary = {
  analysis_year?: number | null;
  consider_curtailment?: boolean;
  curtailment_percent?: number | null;
  primary_count?: number | null;
  capacity_mw?: number | null;
  net_energy_mwh?: number | null;
  equivalent_hours?: number | null;
};

export type ArchivedReportMeta = {
  id: string;
  filename: string;
  template?: string | null;
  generated_at: string;
  size_bytes: number;
  sha256: string;
  summary?: ArchivedReportSummary;
};

export type ArchivedProject = {
  id: string;
  name: string;
  type: string;
  assessment_source?: string | null;
  region: string;
  status: ArchivedProjectStatus;
  created_at: string;
  updated_at: string;
  last_active_at: string;
  archived_at?: string | null;
  file_count?: number;
  files?: Record<string, ArchivedFileSlot | null>;
  engineering_files?: { id: string; name: string }[];
  latest_report?: ArchivedReportMeta | null;
};

export type ReportHistoryItem = ArchivedReportMeta & {
  project_id: string | null;
  project_name: string;
  project_type: string;
  region: string;
  project_exists: boolean;
  latest_report_available: boolean;
};

export type ReportHistoryResponse = {
  total: number;
  items: ReportHistoryItem[];
};

export class ArchiveApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch("/api/v1" + path, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const detail =
      typeof body?.detail === "string"
        ? body.detail
        : `请求失败 (${response.status})`;
    throw new ArchiveApiError(response.status, detail);
  }
  return (await response.json()) as T;
}

export function listArchivedProjects(params?: {
  status?: "active" | "archived" | "all";
  type?: string;
  q?: string;
}) {
  const query = new URLSearchParams();
  if (params?.status) query.set("status", params.status);
  if (params?.type) query.set("type", params.type);
  if (params?.q) query.set("q", params.q);
  const suffix = query.toString() ? "?" + query.toString() : "";
  return requestJson<ArchivedProject[]>("/projects" + suffix);
}

export function createArchivedProject(body: {
  id?: string;
  name: string;
  type: string;
  assessment_source?: string;
  region?: string;
}) {
  return requestJson<ArchivedProject>("/projects", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function getArchivedProject(projectId: string, signal?: AbortSignal) {
  return requestJson<ArchivedProject>(
    "/projects/" + encodeURIComponent(projectId),
    { signal },
  );
}

export function updateArchivedProject(
  projectId: string,
  patch: {
    name?: string;
    type?: string;
    assessment_source?: string | null;
    region?: string;
    status?: ArchivedProjectStatus;
    touch_active?: boolean;
    files?: Record<string, ArchivedFileSlot | null>;
    engineering_files?: { id: string; name: string }[];
  },
) {
  return requestJson<ArchivedProject>(
    "/projects/" + encodeURIComponent(projectId),
    {
      method: "PATCH",
      body: JSON.stringify(patch),
    },
  );
}

export function deleteArchivedProject(projectId: string) {
  return requestJson<{ deleted: boolean; id: string }>(
    "/projects/" + encodeURIComponent(projectId),
    {
      method: "DELETE",
    },
  );
}

export function syncLegacyProjects(
  projects: {
    id: string | number;
    name: string;
    type: string;
    assessment_source?: string;
    region: string;
    status?: ArchivedProjectStatus;
    files?: Record<string, ArchivedFileSlot | null>;
    engineering_files?: { id: string; name: string }[];
    latest_report_id?: string;
    latest_report_filename?: string;
  }[],
) {
  return requestJson<{ created: string[]; skipped: string[] }>(
    "/projects/sync-legacy",
    {
      method: "POST",
      body: JSON.stringify({ projects }),
    },
  );
}

export function listReportHistory(params?: {
  q?: string;
  project_id?: string;
  type?: string;
  limit?: number;
  offset?: number;
}) {
  const query = new URLSearchParams();
  if (params?.q) query.set("q", params.q);
  if (params?.project_id) query.set("project_id", params.project_id);
  if (params?.type) query.set("type", params.type);
  if (params?.limit != null) query.set("limit", String(params.limit));
  if (params?.offset != null) query.set("offset", String(params.offset));
  const suffix = query.toString() ? "?" + query.toString() : "";
  return requestJson<ReportHistoryResponse>("/reports/history" + suffix);
}

export function deleteReportHistoryItem(historyId: string) {
  return requestJson<{ deleted: boolean; id: string }>(
    "/reports/history/" + encodeURIComponent(historyId),
    {
      method: "DELETE",
    },
  );
}

export function latestReportUrl(projectId: string) {
  return "/api/v1/projects/" + encodeURIComponent(projectId) + "/report/latest";
}

export function formatArchiveDate(iso?: string | null) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 16).replace("T", " ");
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export async function downloadArchiveFile(href: string, fallbackName: string) {
  const response = await fetch(href);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(
      typeof body?.detail === "string"
        ? body.detail
        : `下载失败 (${response.status})`,
    );
  }
  const blob = await response.blob();
  const encoded = response.headers
    .get("Content-Disposition")
    ?.match(/filename\*=UTF-8''([^;\s]+)/i)?.[1];
  const filename = encoded ? decodeURIComponent(encoded) : fallbackName;
  const picker = (
    window as unknown as {
      showSaveFilePicker?: (options?: {
        suggestedName?: string;
      }) => Promise<FileSystemFileHandle>;
    }
  ).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker({ suggestedName: filename });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return filename;
    } catch (cause) {
      if ((cause as DOMException)?.name === "AbortError") return "";
    }
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return filename;
}
