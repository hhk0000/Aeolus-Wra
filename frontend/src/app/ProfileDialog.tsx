import { PaletteEditor } from "./ChartPalette";
import { useEffect, useRef, useState } from "react";
import {
  defaultProfile,
  persistProfile,
  profileInitials,
  themeOptions,
  type ThemeId,
  type Profile,
} from "./profile";

import {
  readingControls,
  readingDefault,
  type ReadingSettings,
} from "./chartReading";

const avatarFileTypes = ["image/jpeg", "image/png", "image/webp"];

async function avatarThumbnail(file: File) {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器无法处理这张图片。");
    const side = Math.min(bitmap.width, bitmap.height);
    context.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    return canvas.toDataURL("image/webp", 0.9);
  } finally {
    bitmap.close();
  }
}

export default function ProfileDialog({
  profile,
  reading,
  theme,
  onSave,
  onDismiss,
}: {
  profile: Profile;
  reading: ReadingSettings;
  theme: ThemeId;
  onSave: (profile: Profile, reading: ReadingSettings, theme: ThemeId) => void;
  onDismiss: () => void;
}) {
  const avatarInput = useRef<HTMLInputElement>(null);
  const profileDialog = useRef<HTMLDialogElement>(null);
  const avatarRequest = useRef(0);
  const [draftProfile, setDraftProfile] = useState(profile);
  const [paletteTab, showPalette] = useState(false);
  const [draftReading, setDraftReading] = useState(reading);
  const [densityMinimum, setDensityMinimum] = useState(
    String(reading.densityMinimum),
  );
  const [draftTheme, setDraftTheme] = useState(theme);
  const [profileError, setProfileError] = useState("");
  const [profileBusy, setProfileBusy] = useState(false);
  useEffect(() => {
    const dialog = profileDialog.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  async function chooseAvatar(file: File) {
    const request = ++avatarRequest.current;
    if (!avatarFileTypes.includes(file.type)) {
      setProfileBusy(false);
      setProfileError("请选择 JPG、PNG 或 WebP 图片。");
      return;
    }
    setProfileBusy(true);
    setProfileError("");
    try {
      const image = await avatarThumbnail(file);
      if (request === avatarRequest.current)
        setDraftProfile((current) => ({ ...current, avatar: image }));
    } catch {
      if (request === avatarRequest.current)
        setProfileError("这张图片无法读取，请换一张重试。");
    } finally {
      if (request === avatarRequest.current) setProfileBusy(false);
    }
  }
  function saveProfile() {
    const nickname = draftProfile.nickname.trim();
    if (!nickname) {
      setProfileError("请填写昵称。");
      return;
    }
    const next = { ...draftProfile, nickname };
    try {
      persistProfile(next);
      onSave(
        next,
        { ...draftReading, densityMinimum: Number(densityMinimum) },
        draftTheme,
      );
    } catch {
      setProfileError("浏览器暂时无法保存设置，请重试。");
      return;
    }
  }
  return (
    <dialog
      ref={profileDialog}
      className="modal profile-dialog"
      aria-labelledby="profile-title"
      onClose={onDismiss}
    >
      <h2 id="profile-title">设置</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          saveProfile();
        }}
      >
        <div className="palette-tabs">
          {["常规与排版", "图表配色"].map((t, i) => (
            <button
              key={t}
              type="button"
              aria-pressed={paletteTab === !!i}
              onClick={(e) => {
                if (!i || e.currentTarget.form?.reportValidity())
                  showPalette(!!i);
              }}
            >
              {t}
            </button>
          ))}
        </div>
        {paletteTab ? (
          <PaletteEditor value={draftReading} change={setDraftReading} />
        ) : (
          <>
            <div className="profile-avatar-preview">
              <span className="avatar">
                {draftProfile.avatar ? (
                  <img src={draftProfile.avatar} alt="" />
                ) : (
                  profileInitials(
                    draftProfile.nickname.trim() || defaultProfile.nickname,
                  )
                )}
              </span>
              <button
                className="ww-button"
                type="button"
                disabled={profileBusy}
                onClick={() => avatarInput.current?.click()}
              >
                选择头像
              </button>
              {draftProfile.avatar && (
                <button
                  className="ww-button"
                  type="button"
                  disabled={profileBusy}
                  onClick={() =>
                    setDraftProfile((current) => ({ ...current, avatar: "" }))
                  }
                >
                  移除头像
                </button>
              )}
              <input
                type="file"
                hidden
                aria-label="选择头像图片"
                accept={avatarFileTypes.join(",")}
                ref={avatarInput}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) void chooseAvatar(file);
                }}
              />
            </div>
            <label className="field">
              昵称
              <input
                autoFocus
                required
                maxLength={30}
                value={draftProfile.nickname}
                onChange={(event) => {
                  const nickname = event.target.value;
                  setDraftProfile((current) => ({ ...current, nickname }));
                }}
              />
            </label>
            <label className="field">
              外观主题
              <select
                value={draftTheme}
                onChange={(event) => {
                  const option = themeOptions.find(
                    ({ id }) => id === event.target.value,
                  );
                  if (option) setDraftTheme(option.id);
                }}
              >
                {themeOptions.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="profile-chart-reading">
              <legend>图幅与字号</legend>
              {readingControls.map(([key, label, min, max]) => (
                <label key={key}>
                  <span>{label}</span>
                  <input
                    type="range"
                    aria-label={label}
                    min={min}
                    max={max}
                    value={draftReading[key]}
                    onChange={(event) =>
                      setDraftReading({
                        ...draftReading,
                        [key]: Number(event.target.value),
                      })
                    }
                  />
                  <output>{draftReading[key]}%</output>
                </label>
              ))}
              <label className="profile-density-minimum">
                <span>玫瑰图样式</span>
                <select
                  value={draftReading.roseStyle}
                  onChange={(event) => {
                    const roseStyle = event.target.value;
                    if (roseStyle === "line" || roseStyle === "filled")
                      setDraftReading({ ...draftReading, roseStyle });
                  }}
                >
                  <option value="line">雷达折线</option>
                  <option value="filled">填充雷达</option>
                </select>
              </label>
              <label className="profile-density-minimum">
                <span>空气密度纵轴起点（kg/m³）</span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  required
                  value={densityMinimum}
                  onChange={(event) => setDensityMinimum(event.target.value)}
                />
              </label>
              <button
                type="button"
                className="ww-button"
                onClick={() => {
                  setDraftReading({
                    ...readingDefault,
                    colors: draftReading.colors,
                    paletteId: draftReading.paletteId,
                  });
                  setDensityMinimum(String(readingDefault.densityMinimum));
                }}
              >
                恢复默认
              </button>
            </fieldset>
          </>
        )}
        {profileError && (
          <p className="ww-field-error" role="alert">
            {profileError}
          </p>
        )}
        <div className="project-delete-actions">
          <button
            type="button"
            className="ww-button"
            onClick={() => onDismiss()}
          >
            取消
          </button>
          <button
            type="submit"
            className="ww-button primary"
            disabled={profileBusy}
          >
            保存
          </button>
        </div>
      </form>
    </dialog>
  );
}
