// Ubuntu Node build only; original Sites source/config is unchanged.
import vinext from "vinext";
import tailwindcss from "@tailwindcss/postcss";
import {defineConfig} from "vite";
export default defineConfig({plugins:[vinext()],css:{postcss:{plugins:[tailwindcss()]}}});
