import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        surface: {
          0: "#0e1117",
          1: "#161b22",
          2: "#1c2128",
          3: "#21262d",
        },
        border: {
          DEFAULT: "#2a2f38",
          subtle: "#21262d",
        },
        text: {
          primary: "#e6edf3",
          secondary: "#8b949e",
          muted: "#6e7681",
        },
        accent: {
          blue: "#58a6ff",
          amber: "#d29922",
          red: "#f85149",
          green: "#3fb950",
        },
      },
      fontFamily: {
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "Monaco", "Consolas", "monospace"],
      },
      borderRadius: {
        card: "6px",
      },
      transitionDuration: {
        press: "80ms",
        hover: "150ms",
      },
    },
  },
  plugins: [],
};

export default config;
