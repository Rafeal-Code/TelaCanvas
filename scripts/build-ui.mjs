import { build } from "vite";
import tailwind from "@tailwindcss/vite";
import { copyFile, mkdir } from "node:fs/promises";

const outDir = ".packages/ui";
await build({
  plugins: [tailwind()],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    outDir,
    license: { fileName: "UI-LICENSES.txt" },
    cssTarget: "chrome130",
    lib: { entry: "ui/main.tsx", formats: ["es"], fileName: "liquid", cssFileName: "liquid" },
    rolldownOptions: {
      output: { codeSplitting: false },
      onwarn(warning, warn) {
        if (warning.code !== "MODULE_LEVEL_DIRECTIVE") warn(warning);
      },
    },
    minify: "oxc",
  },
});
await mkdir("vendor", { recursive: true });
await mkdir("styles", { recursive: true });
await copyFile(outDir + "/liquid.js", "vendor/liquid.js");
await copyFile(outDir + "/UI-LICENSES.txt", "vendor/UI-LICENSES.txt");
await copyFile(outDir + "/liquid.css", "styles/liquid.css");
