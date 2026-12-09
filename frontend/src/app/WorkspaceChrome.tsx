import { memo } from "react";
import type { ArchivedProject } from "../features/wind-workspace/projectArchiveApi";
import Icon from "./Icon";
import {
  profileInitials,
  themeOptions,
  type Profile,
  type ThemeId,
} from "./profile";
import type { ReportType } from "./projectTypes";

import { sections } from "./navigation";
const icons = ["grid", "sliders", "chart", "file", "shield", "book"];

type ChromeProps = {
  page: number;
  go: (page: number) => void;
  profile: Profile;
  openProfile: () => void;
};

export const Sidebar = memo(function Sidebar({
  page,
  go,
  profile,
  openProfile,
  reportType,
  theme,
  setTheme,
  health,
}: ChromeProps & {
  reportType?: ReportType;
  theme: ThemeId;
  setTheme: (theme: ThemeId) => void;
  health: string;
}) {
  return (
    <aside className="sidebar">
      <a
        className="brand"
        href="/"
        aria-label="Aeolus 项目管理中心"
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
            return;
          event.preventDefault();
          go(0);
        }}
      >
        <img className="brand-icon" src="/favicon.png" alt="" />
        <span>Aeolus</span>
      </a>
      <nav aria-label="工作中心">
        {sections.map((s, i) => {
          if (i === 4 && reportType === "风资源评估") return null;
          return (
            <button
              key={s}
              className={`nav-item ${page === i ? "active" : ""}`}
              onClick={() => go(i)}
              title={s}
              aria-current={page === i ? "page" : undefined}
            >
              <Icon name={icons[i]} />
              {s}
              {page === i && <span className="nav-dot" />}
            </button>
          );
        })}
      </nav>
      <div className="sidebar-footer">
        <details className="sidebar-appearance">
          <summary>
            <span>外观主题</span>
            <span className="appearance-current">
              {themeOptions.find((t) => t.id === theme)?.label}
            </span>
          </summary>
          <div
            className="appearance-swatches"
            role="group"
            aria-label="界面配色方案"
          >
            {themeOptions.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`theme-chip ${theme === item.id ? "active" : ""}`}
                onClick={() => setTheme(item.id)}
                aria-pressed={theme === item.id}
                title={`切换至${item.label}主题`}
              >
                <i style={{ background: item.swatch }} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </details>
        <div className="sidebar-service">
          <span className="service">
            <i className={health === "分析服务已连接" ? "connected" : ""} />
            {health}
          </span>
        </div>
        <button
          className="profile profile-edit"
          type="button"
          onClick={openProfile}
          aria-label="编辑个人信息"
        >
          <span className="avatar">
            {profile.avatar ? (
              <img src={profile.avatar} alt="" />
            ) : (
              profileInitials(profile.nickname)
            )}
          </span>
          <span className="profile-copy">
            <strong>{profile.nickname}</strong>
            <small>个人设置</small>
          </span>
        </button>
      </div>
    </aside>
  );
});

export const Topbar = memo(function Topbar({
  page,
  go,
  profile,
  openProfile,
  current,
  selected,
  projects,
  onProjectChange,
}: ChromeProps & {
  current?: ArchivedProject;
  selected: string;
  projects: ArchivedProject[];
  onProjectChange: (id: string) => void;
}) {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <span className="topbar-crumb">
          <button type="button" className="crumb-home" onClick={() => go(0)}>
            Aeolus Wra
          </button>
          {page !== 0 && page !== 5 && current && (
            <>
              <span className="slash">/</span>
              <span className="topbar-project-picker" title={current.name}>
                <span className="topbar-project-sizer" aria-hidden="true">
                  {current.name}
                </span>
                <select
                  className="topbar-project-select"
                  aria-label="当前项目"
                  value={selected}
                  onChange={(event) => onProjectChange(event.target.value)}
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </span>
            </>
          )}
          <span className="slash">/</span> <strong>{sections[page]}</strong>
        </span>
      </div>
      <div className="topbar-right">
        <button
          type="button"
          className="topbar-avatar-btn"
          onClick={openProfile}
          aria-label="个人信息"
        >
          <span className="avatar mini">
            {profile.avatar ? (
              <img src={profile.avatar} alt={profile.nickname} />
            ) : (
              profileInitials(profile.nickname)
            )}
          </span>
        </button>
      </div>
      <span className="scroll-progress-bar" aria-hidden="true" />
    </header>
  );
});
