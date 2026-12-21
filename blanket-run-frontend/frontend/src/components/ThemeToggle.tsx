import { useTheme } from "../lib/theme";

/** Light and dark switch: a plain pill track with a white knob, on when dark mode is on. */
export function ThemeToggle() {
  const { theme, toggle } = useTheme();
  const dark = theme === "dark";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Dark mode"
      title={dark ? "Switch to light mode" : "Switch to dark mode"}
      className="switch switch-theme"
      onClick={toggle}
    >
      <span />
    </button>
  );
}
