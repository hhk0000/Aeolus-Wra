import {
  engineeringNavigation,
  engineeringStatus,
  engineeringLevel,
} from "./engineeringNavigation";
import type { WorkspaceState, WorkspaceTab } from "./model";
import "./engineeringNavigation.css";

interface Props {
  state: WorkspaceState;
  navigation: ReturnType<typeof engineeringNavigation>;
  go: (tab: WorkspaceTab) => void;
}

export default function EngineeringNavigation({
  state,
  navigation,
  go,
}: Props) {
  const { groups, current, guided } = navigation;
  const status = engineeringStatus(state);
  function label(id: WorkspaceTab) {
    return !guided.includes(id) && (!status[id] || status[id] === "缺参考资料")
      ? "可选"
      : status[id];
  }
  function item(id: WorkspaceTab, title: string) {
    const active = current.id === id;
    const note = label(id) ?? "可选";
    return (
      <button
        key={id}
        title={note}
        aria-label={title + " · " + note}
        type="button"
        aria-current={active ? "step" : undefined}
        onClick={() => go(id)}
      >
        <span>{title}</span>
        <span
          role="img"
          title={note}
          aria-label={note}
          className={`ww-step-dot ww-step-dot-${engineeringLevel(note)}`}
        />
      </button>
    );
  }
  return (
    <nav className="eng-navigation" aria-label="可研初设分析流程">
      <select
        aria-label="切换分析步骤"
        value={current.id}
        onChange={(e) => go(e.target.value as WorkspaceTab)}
      >
        {groups.map(({ title, steps }) => (
          <optgroup key={title} label={title}>
            {steps.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
                {label(id) && " · " + label(id)}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {groups.map(({ title, steps }, i) => (
        <div key={title} role="group" aria-label={title}>
          <div className="eng-nav-group">
            <span>0{i + 1}</span>
            {title}
          </div>
          {steps.map((s) => item(s.id, s.title))}
        </div>
      ))}
    </nav>
  );
}
