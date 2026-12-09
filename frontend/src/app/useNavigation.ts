import { useCallback, useEffect, useRef, useState } from "react";
import {
  parseLocation,
  serializeNavigation,
  type Navigation,
} from "./navigation";

function savedProject() {
  try {
    return localStorage.getItem("aeolus.selected.v1") ?? "";
  } catch {
    return "";
  }
}

export function useNavigation() {
  const [fallbackProject] = useState(savedProject);
  const [navigation, setNavigation] = useState(() => {
    const location = parseLocation(window.location.search, fallbackProject);
    if (location.kind !== "workspace")
      throw new Error("Expected workspace URL");
    return location.navigation;
  });
  const current = useRef(navigation);

  useEffect(() => {
    function restore() {
      const location = parseLocation(window.location.search, fallbackProject);
      if (location.kind === "workspace") {
        current.current = location.navigation;
        setNavigation(location.navigation);
      }
    }
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [fallbackProject]);

  const navigate = useCallback(
    (update: Partial<Navigation>, replace = false) => {
      const previous = current.current;
      const next = { ...previous, ...update };
      const url = new URL(window.location.href);
      const query = serializeNavigation(next, url.search);
      if (url.searchParams.toString() !== query) {
        url.search = query;
        if (replace) window.history.replaceState(window.history.state, "", url);
        else {
          // Capture the initial selection before leaving a legacy URL.
          url.search = serializeNavigation(previous, window.location.search);
          if (url.href !== window.location.href)
            window.history.replaceState(window.history.state, "", url);
          url.search = query;
          window.history.pushState(null, "", url);
        }
      }
      current.current = next;
      setNavigation(next);
    },
    [],
  );

  return { navigation, current, navigate };
}
