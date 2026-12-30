/**
 * Shows the page in the look of its notebook: dark for projects, black on white for tables.
 * public/boot.js reads what is remembered here and sets the same colours before the app loads.
 */
export function setLook(modern: boolean): void {
  const html = document.documentElement;
  html.classList.toggle("modern", modern);
  html.style.background = modern ? "#0f1215" : "";
  html.style.color = modern ? "#eef1ef" : "";
  html.style.colorScheme = modern ? "dark" : "";
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", modern ? "#0f1215" : "#ffffff");
  try {
    localStorage.setItem("look", modern ? "modern" : "paper");
  } catch {
    // Without storage the next start is white for a moment, nothing more.
  }
}
