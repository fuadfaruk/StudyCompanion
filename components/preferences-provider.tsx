"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useTheme } from "next-themes";
import { apiFetch } from "@/lib/client";

type Preferences = {
  sound: boolean;
  reducedMotion: boolean;
  toggleSound: () => void;
  setSound: (value: boolean) => void;
  setReducedMotion: (value: boolean) => void;
  setThemePreference: (value: "dark" | "light") => void;
};

const PreferencesContext = createContext<Preferences | null>(null);

type SettingsPayload = {
  settings: {
    theme: string;
    sound: boolean;
    reducedMotion: boolean;
  };
};

export function PreferencesProvider({ children }: { children: React.ReactNode }) {
  const { setTheme } = useTheme();
  const [sound, setSoundState] = useState(true);
  const [reducedMotion, setReducedMotionState] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    apiFetch<SettingsPayload>("/api/settings")
      .then((payload) => {
        if (!active) return;
        setSoundState(payload.settings.sound);
        setReducedMotionState(payload.settings.reducedMotion);
        if (payload.settings.theme === "light" || payload.settings.theme === "dark") {
          setTheme(payload.settings.theme);
        }
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
    return () => {
      active = false;
    };
  }, [setTheme]);

  useEffect(() => {
    document.documentElement.classList.toggle("no-motion", reducedMotion);
  }, [reducedMotion]);

  const patch = useCallback((body: Record<string, unknown>) => {
    void apiFetch("/api/settings", { method: "PATCH", body: JSON.stringify(body) }).catch(() => undefined);
  }, []);

  const setSound = useCallback(
    (value: boolean) => {
      setSoundState(value);
      patch({ sound: value });
    },
    [patch],
  );
  const toggleSound = useCallback(() => setSound(!sound), [setSound, sound]);
  const setReducedMotion = useCallback(
    (value: boolean) => {
      setReducedMotionState(value);
      patch({ reducedMotion: value });
    },
    [patch],
  );
  const setThemePreference = useCallback(
    (value: "dark" | "light") => {
      setTheme(value);
      patch({ theme: value });
    },
    [patch, setTheme],
  );

  const value = useMemo<Preferences>(
    () => ({
      sound,
      reducedMotion,
      toggleSound,
      setSound,
      setReducedMotion,
      setThemePreference,
    }),
    [reducedMotion, setReducedMotion, setSound, setThemePreference, sound, toggleSound],
  );

  return (
    <PreferencesContext.Provider value={value}>
      <span className="hidden" data-preferences-loaded={loaded ? "true" : "false"} />
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences(): Preferences {
  const value = useContext(PreferencesContext);
  if (!value) throw new Error("usePreferences must be used inside PreferencesProvider");
  return value;
}
