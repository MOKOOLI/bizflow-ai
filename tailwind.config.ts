import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        ink: "#071014",
        panel: "#0D191E",
        line: "rgba(148, 183, 184, 0.13)",
        mint: "#6EE7C1",
        muted: "#8CA1A3"
      },
      boxShadow: {
        glow: "0 0 50px rgba(67, 213, 171, 0.10)"
      }
    }
  },
  plugins: []
};

export default config;
