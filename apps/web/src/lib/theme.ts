// App theme: the dark terminal palette (default, no attribute) or "paper", a light editorial one (globals.css).
export type Theme = "dark" | "paper";
export const THEME_KEY = "qt-theme";
/** Sets <html data-theme> before first paint, so a light page never flashes dark. */
export const THEME_RESTORE_SCRIPT = `try{if(window.localStorage.getItem("${THEME_KEY}")==="paper")document.documentElement.setAttribute("data-theme","paper");}catch(e){}`;
