import type { ReactNode } from "react";
const paths = {
  wind: "M3 8h11a3 3 0 1 0-3-3M2 12h17a2 2 0 1 1-2 2M5 16h6a3 3 0 1 1-3 3",
  map: "M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16m6-14v16",
  curve: "M3 3v18h18M6 16c6 0 4-10 10-10h5",
  energy: "M14 2L4 14h7l-1 8 10-13h-7z",
  upload: "M12 16V3m-5 5 5-5 5 5M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5",
  trash: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  arrow: "M5 12h14m-6-6 6 6-6 6",
};
export function Glyph({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function MaterialRow({
  icon,
  title,
  name,
  meta,
  status,
  remove,
  children,
  disabled,
}: {
  icon: keyof typeof paths;
  title: string;
  name?: string;
  meta: string;
  status?: string;
  remove?: () => void;
  children?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <div className="mat-entry">
      <div className="mat-row">
        <div className="mat-kind">
          <span data-icon={icon}>
            <Glyph name={icon} />
          </span>
          {title}
        </div>
        <div className="mat-file">
          {name && <b title={name}>{name}</b>}
          <small>{meta}</small>
        </div>
        <span className={!name ? "mat-empty" : status ? "mat-note" : "mat-ok"}>
          {name ? status || "已导入" : "未上传"}
        </span>
        {remove && (
          <button
            type="button"
            disabled={disabled}
            className="mat-delete"
            title={"移除 " + name}
            aria-label={"移除 " + name}
            onClick={remove}
          >
            <Glyph name="trash" />
          </button>
        )}
      </div>
      {children}
    </div>
  );
}
