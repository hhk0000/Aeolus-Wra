const profileKey = "aeolus.profile.v1";
const avatarKey = "aeolus.profile.avatar";
export const themeKey = "aeolus.theme.v1";
export type ThemeId = "fir" | "ocean" | "workbench" | "slate";
export const themeOptions: { id: ThemeId; label: string; swatch: string }[] = [
  { id: "fir", label: "浅绿", swatch: "#2f8556" },
  { id: "ocean", label: "蓝色", swatch: "#2b7a9e" },
  { id: "workbench", label: "青绿", swatch: "#14665d" },
  { id: "slate", label: "深灰", swatch: "#1e293b" },
];
export function loadTheme(): ThemeId {
  try {
    const saved = localStorage.getItem(themeKey);
    if (
      saved === "fir" ||
      saved === "ocean" ||
      saved === "workbench" ||
      saved === "slate"
    ) {
      return saved;
    }
  } catch {
    /* Ignore storage access issues */
  }
  return "workbench";
}
export type Profile = { nickname: string; avatar: string };
export const defaultProfile: Profile = { nickname: "HHK", avatar: "" };

export function loadProfile(): Profile {
  try {
    const saved = JSON.parse(
      localStorage.getItem(profileKey) ?? "null",
    ) as Partial<Profile> | null;
    return {
      nickname:
        (typeof saved?.nickname === "string" && saved.nickname.trim()) ||
        defaultProfile.nickname,
      avatar:
        typeof saved?.avatar === "string"
          ? saved.avatar
          : (localStorage.getItem(avatarKey) ?? ""),
    };
  } catch {
    return defaultProfile;
  }
}

export function profileInitials(nickname: string) {
  return /^[a-z0-9]{1,3}$/i.test(nickname)
    ? nickname
    : Array.from(nickname).slice(0, 2).join("");
}

export function persistProfile(profile: Profile) {
  localStorage.setItem(profileKey, JSON.stringify(profile));
}
