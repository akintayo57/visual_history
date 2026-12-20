(() => {
  const PLATES = {
    timelines: {
      kicker: "Plate 01 / Chronology",
      heading: "Turning Points in Sequence",
      description:
        "Visual chronologies connecting cause, context, and consequence across eras so complex histories can be read at a glance.",
      rotation: 0,
    },
    cartography: {
      kicker: "Plate 02 / Geography",
      heading: "Places, Routes, and Borders",
      description:
        "Comparative maps and spatial stories showing how trade routes, cities, and landscapes evolved across generations.",
      rotation: 120,
    },
    archives: {
      kicker: "Plate 03 / Primary Sources",
      heading: "Photographs & Cultural Artifacts",
      description:
        "Annotated plates pairing historical imagery, manuscripts, and objects with clear, accessible context.",
      rotation: 240,
    },
  };

  const root = document.documentElement;
  const themeToggle = document.getElementById("theme-toggle");
  const themeLabel = document.getElementById("theme-toggle-label");
  const yearEl = document.getElementById("current-year");

  if (yearEl) {
    yearEl.textContent = String(new Date().getFullYear());
  }

  // Theme management (honors saved preference, falls back to OS preference)
  const STORAGE_KEY = "visual-history-theme";
  const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

  function applyTheme(theme) {
    const isDark = theme === "dark";
    root.setAttribute("data-theme", isDark ? "dark" : "light");
    if (themeToggle && themeLabel) {
      themeToggle.setAttribute("aria-pressed", String(isDark));
      themeLabel.textContent = isDark ? "Daylight" : "Darkroom";
    }
  }

  let savedTheme = null;
  try {
    savedTheme = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    savedTheme = null;
  }

  applyTheme(savedTheme || (mediaQuery.matches ? "dark" : "light"));

  if (themeToggle) {
    themeToggle.addEventListener("click", () => {
      const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      applyTheme(next);
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // Ignore storage errors in restricted browsing modes
      }
    });
  }

  // Interactive curatorial plate tabs
  const tabs = Array.from(document.querySelectorAll(".plate-tab"));
  const panel = document.getElementById("plate-panel");
  const copyWrap = document.getElementById("plate-copy");
  const kickerEl = document.getElementById("plate-kicker");
  const headingEl = document.getElementById("plate-heading");
  const descEl = document.getElementById("plate-description");
  const ringEl = document.getElementById("plate-ring");

  let transitionTimer = null;

  function selectPlate(tab) {
    const key = tab.dataset.plate;
    const data = PLATES[key];
    if (!data) return;

    tabs.forEach((btn) => {
      btn.setAttribute("aria-selected", String(btn === tab));
    });

    if (panel) {
      panel.setAttribute("aria-labelledby", tab.id);
    }

    if (ringEl) {
      ringEl.style.transform = `rotate(${data.rotation}deg)`;
    }

    if (!copyWrap || !kickerEl || !headingEl || !descEl) return;

    window.clearTimeout(transitionTimer);
    copyWrap.classList.add("is-transitioning");

    transitionTimer = window.setTimeout(() => {
      kickerEl.textContent = data.kicker;
      headingEl.textContent = data.heading;
      descEl.textContent = data.description;
      copyWrap.classList.remove("is-transitioning");
    }, 150);
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => selectPlate(tab));
    tab.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      event.preventDefault();
      const delta = event.key === "ArrowRight" ? 1 : -1;
      const nextTab = tabs[(index + delta + tabs.length) % tabs.length];
      nextTab.focus();
      selectPlate(nextTab);
    });
  });
})();
