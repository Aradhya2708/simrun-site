// The menu button on small screens: opens and closes the nav of the bar it belongs to ([data-menu]).
(() => {
  "use strict";
  document.querySelectorAll("[data-menu-toggle]").forEach((button) => {
    const bar = button.closest("[data-menu]");
    if (!bar) return;
    const set = (open) => {
      bar.toggleAttribute("data-open", open);
      button.setAttribute("aria-expanded", String(open));
      button.setAttribute("aria-label", open ? "Close menu" : "Menu");
    };
    button.addEventListener("click", (event) => { event.stopPropagation(); set(!bar.hasAttribute("data-open")); });
    bar.querySelectorAll("nav a, .links a").forEach((a) => a.addEventListener("click", () => set(false)));
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && bar.hasAttribute("data-open")) { set(false); button.focus(); }
    });
    document.addEventListener("click", (event) => { if (!bar.contains(event.target)) set(false); });
    window.matchMedia("(min-width: 901px)").addEventListener("change", (m) => { if (m.matches) set(false); });
  });
})();
