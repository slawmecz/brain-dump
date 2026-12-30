// A notebook of projects is dark. Its colours are set here, before the app and its styles have
// loaded, so it never starts white. The app remembers the look of the notebook it last showed
// (src/app/look.ts); these colours are the ones src/modern/modern.css uses.
try {
  if (localStorage.getItem("look") === "modern") {
    const html = document.documentElement;
    html.classList.add("modern");
    html.style.background = "#0f1215";
    html.style.color = "#eef1ef";
    html.style.colorScheme = "dark";
  }
} catch {
  // No storage: the page starts white for a moment.
}
