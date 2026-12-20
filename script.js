(() => {
  const DATA = window.VISUAL_HISTORY_DATA;
  if (!DATA || !window.L) return;

  const GUYANA = DATA.territories.find((t) => t.id === "guyana");
  const PLACES = DATA.guyanaPlaces;

  // DOM References
  const root = document.documentElement;
  const themeToggle = document.getElementById("theme-toggle");
  const themeLabel = document.getElementById("theme-toggle-label");
  const territoryListEl = document.getElementById("territory-list");
  const mapEl = document.getElementById("guyana-map");
  const placesListEl = document.getElementById("places-list");
  const resultsCountEl = document.getElementById("results-count");
  const searchInput = document.getElementById("place-search");
  const countyButtons = Array.from(document.querySelectorAll(".filter-chip"));
  const directoryView = document.getElementById("directory-view");
  const dossierView = document.getElementById("dossier-view");
  const dossierBackBtn = document.getElementById("dossier-back");
  const dossierPrevBtn = document.getElementById("dossier-prev");
  const dossierNextBtn = document.getElementById("dossier-next");
  const dossierIndexEl = document.getElementById("dossier-index");
  const dossierKickerEl = document.getElementById("dossier-kicker");
  const dossierNameEl = document.getElementById("dossier-name");
  const dossierSummaryEl = document.getElementById("dossier-summary");
  const dossierCountyEl = document.getElementById("dossier-county");
  const dossierCharterEl = document.getElementById("dossier-charter");
  const dossierRegionEl = document.getElementById("dossier-region");
  const dossierCoordsEl = document.getElementById("dossier-coords");
  const dossierGeographyEl = document.getElementById("dossier-geography");
  const dossierHistoryEl = document.getElementById("dossier-history");
  const dossierLandmarksEl = document.getElementById("dossier-landmarks");
  const dossierZoomBtn = document.getElementById("dossier-zoom");
  const dossierResetBtn = document.getElementById("dossier-reset");
  const basemapButtons = Array.from(document.querySelectorAll("[data-basemap]"));
  const toggleLabelsBtn = document.getElementById("toggle-labels");
  const resetMapBtn = document.getElementById("reset-map-btn");
  const coordReadoutEl = document.getElementById("coord-readout");
  const toastEl = document.getElementById("territory-toast");
  const toastTextEl = document.getElementById("territory-toast-text");
  const toastCloseBtn = document.getElementById("territory-toast-close");

  // Application State
  const state = {
    theme: "light",
    basemap: "atlas",
    showLabels: true,
    county: "All",
    query: "",
    selectedId: null,
    hoveredId: null,
  };

  // =========================================================================
  // 1. Initialize Leaflet Map & Tile Layers
  // =========================================================================
  const map = L.map("guyana-map", {
    center: GUYANA.center,
    zoom: GUYANA.zoom,
    zoomSnap: 0.25,
    minZoom: 5,
    maxZoom: 16,
    zoomControl: false,
    scrollWheelZoom: true,
  });

  L.control.zoom({ position: "topleft" }).addTo(map);
  L.control.scale({ position: "bottomright", imperial: false, maxWidth: 120 }).addTo(map);

  const TILE_LAYERS = {
    atlasLight: L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}",
      {
        maxZoom: 18,
        attribution: "Tiles &copy; Esri &mdash; Esri, TomTom, Garmin, FAO, NOAA, USGS",
      }
    ),
    atlasDark: L.layerGroup([
      L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
        {
          maxZoom: 16,
          attribution: "Tiles &copy; Esri &mdash; Esri, HERE, Garmin, OpenStreetMap contributors",
        }
      ),
      L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
        {
          maxZoom: 16,
          opacity: 0.72,
        }
      ),
    ]),
    satellite: L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      {
        maxZoom: 18,
        attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics",
      }
    ),
  };

  let activeTileLayer = null;

  function syncBasemap() {
    let targetLayer;
    if (state.basemap === "satellite") {
      targetLayer = TILE_LAYERS.satellite;
    } else {
      targetLayer =
        state.theme === "dark" ? TILE_LAYERS.atlasDark : TILE_LAYERS.atlasLight;
    }

    if (activeTileLayer !== targetLayer) {
      if (activeTileLayer) map.removeLayer(activeTileLayer);
      targetLayer.addTo(map);
      activeTileLayer = targetLayer;
    }

    mapEl.classList.toggle("basemap-atlas", state.basemap === "atlas");
    mapEl.classList.toggle("basemap-satellite", state.basemap === "satellite");

    basemapButtons.forEach((btn) => {
      const active = btn.dataset.basemap === state.basemap;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }

  // Fit map to all 10 municipalities comfortably
  function fitPlaces(places, animate = true) {
    if (!places.length) {
      map.fitBounds(GUYANA.bounds, { padding: [36, 36], animate });
      return;
    }
    if (places.length === 1) {
      map.flyTo([places[0].lat, places[0].lng], 10, { duration: animate ? 0.8 : 0 });
      return;
    }
    const bounds = L.latLngBounds(places.map((p) => [p.lat, p.lng]));
    map.fitBounds(bounds.pad(0.08), { padding: [36, 36], maxZoom: 9.5, animate });
  }

  // Live cursor coordinate readout
  map.on("mousemove", (event) => {
    if (!coordReadoutEl) return;
    const { lat, lng } = event.latlng;
    const ns = lat >= 0 ? "N" : "S";
    const ew = lng >= 0 ? "E" : "W";
    coordReadoutEl.textContent = `${Math.abs(lat).toFixed(3)}° ${ns}, ${Math.abs(lng).toFixed(3)}° ${ew}`;
  });

  // =========================================================================
  // 2. Plot Guyana's 10 Official Municipalities
  // =========================================================================
  const markersById = new Map();

  function tooltipPlacement(place) {
    const custom = {
      georgetown: { direction: "top", offset: [30, -15] },
      "new-amsterdam": { direction: "top", offset: [14, -14] },
      "rose-hall": { direction: "right", offset: [12, -2] },
      corriverton: { direction: "right", offset: [12, 4] },
      linden: { direction: "bottom", offset: [-4, 13] },
      "anna-regina": { direction: "left", offset: [-12, -2] },
    };
    if (custom[place.id]) return custom[place.id];
    if (place.labelOffset === "left") return { direction: "left", offset: [-11, 0] };
    if (place.labelOffset === "top") return { direction: "top", offset: [0, -13] };
    if (place.labelOffset === "bottom") return { direction: "bottom", offset: [0, 12] };
    return { direction: "right", offset: [11, 0] };
  }

  PLACES.forEach((place) => {
    const icon = L.divIcon({
      className: "vh-marker-wrap",
      iconSize: [24, 24],
      iconAnchor: [12, 12],
      html: `
        <div class="vh-pin ${place.isCapital ? "is-capital" : ""}" data-place-id="${place.id}">
          <span class="vh-pin-ring"></span>
          <span class="vh-pin-core"></span>
        </div>
      `,
    });

    const marker = L.marker([place.lat, place.lng], {
      icon,
      title: `${place.name} (${place.type})`,
      zIndexOffset: place.isCapital ? 200 : 100,
    }).addTo(map);

    const tip = tooltipPlacement(place);
    marker.bindTooltip(place.name, {
      permanent: true,
      direction: tip.direction,
      offset: tip.offset,
      className: `vh-tooltip ${place.isCapital ? "is-capital-label" : ""}`,
    });

    marker.on("click", () => {
      selectPlace(place.id, { fly: true, zoom: 10 });
    });

    marker.on("mouseover", () => setHoveredPlace(place.id));
    marker.on("mouseout", () => setHoveredPlace(null));

    markersById.set(place.id, marker);
  });

  function updateMarkerStates(visibleIds) {
    markersById.forEach((marker, id) => {
      const el = marker.getElement();
      const pin = el ? el.querySelector(".vh-pin") : null;
      const isVisible = visibleIds.has(id);
      const isSelected = state.selectedId === id;
      const isHovered = state.hoveredId === id;

      if (pin) {
        pin.classList.toggle("is-dimmed", !isVisible);
        pin.classList.toggle("is-selected", isSelected);
        pin.classList.toggle("is-hovered", isHovered);
      }

      const tooltipEl = marker.getTooltip() ? marker.getTooltip().getElement() : null;
      if (tooltipEl) {
        tooltipEl.style.display = isVisible ? "" : "none";
      }

      marker.setZIndexOffset(isSelected ? 400 : isHovered ? 300 : id === "georgetown" ? 200 : 100);
    });
  }

  // =========================================================================
  // 3. Filtering, Gazetteer List & Location Dossier
  // =========================================================================
  function getFilteredPlaces() {
    const q = state.query.trim().toLowerCase();
    return PLACES.filter((place) => {
      const matchesCounty = state.county === "All" || place.county === state.county;
      if (!matchesCounty) return false;
      if (!q) return true;
      const haystack = [
        place.name,
        place.type,
        place.county,
        place.regionName,
        `region ${place.regionNumber}`,
        place.geography,
        place.summary,
        place.history,
        String(place.charterYear),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }

  function renderPlacesList() {
    const filtered = getFilteredPlaces();
    const visibleIds = new Set(filtered.map((p) => p.id));

    if (resultsCountEl) {
      const label = filtered.length === 1 ? "municipality" : "municipalities";
      resultsCountEl.textContent = `${filtered.length} ${label}`;
    }

    placesListEl.innerHTML = "";

    if (!filtered.length) {
      const empty = document.createElement("li");
      empty.className = "empty-state";
      empty.textContent = "No towns or cities match your current filter.";
      placesListEl.appendChild(empty);
      updateMarkerStates(visibleIds);
      return;
    }

    filtered.forEach((place) => {
      const li = document.createElement("li");
      li.className = "place-item";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.id = `place-item-${place.id}`;
      btn.className = "place-btn";
      btn.dataset.placeId = place.id;
      if (state.hoveredId === place.id) {
        btn.classList.add("is-highlighted");
      }

      const regionalNote = place.isRegionalCapital
        ? `Region ${place.regionNumber} Capital · ${place.county}`
        : `Region ${place.regionNumber} · ${place.county}`;

      btn.innerHTML = `
        <span class="place-dot ${place.isCapital ? "is-capital" : ""}" aria-hidden="true"></span>
        <span class="place-main">
          <span class="place-name-row">
            <span class="place-name">${place.name}</span>
            ${place.isCapital ? '<span class="place-tag">Capital</span>' : ""}
          </span>
          <span class="place-sub">${regionalNote}</span>
        </span>
        <span class="place-year">${place.charterYear}</span>
      `;

      btn.addEventListener("click", () => selectPlace(place.id, { fly: true, zoom: 10 }));
      btn.addEventListener("mouseenter", () => setHoveredPlace(place.id));
      btn.addEventListener("mouseleave", () => setHoveredPlace(null));

      li.appendChild(btn);
      placesListEl.appendChild(li);
    });

    updateMarkerStates(visibleIds);
  }

  function setHoveredPlace(id) {
    state.hoveredId = id;
    const filtered = getFilteredPlaces();
    updateMarkerStates(new Set(filtered.map((p) => p.id)));

    const listBtns = placesListEl.querySelectorAll(".place-btn");
    listBtns.forEach((btn) => {
      btn.classList.toggle("is-highlighted", btn.dataset.placeId === id);
    });
  }

  function selectPlace(id, options = { fly: true, zoom: 10 }) {
    const place = PLACES.find((p) => p.id === id);
    if (!place) return;

    state.selectedId = id;
    const index = PLACES.findIndex((p) => p.id === id);

    directoryView.hidden = true;
    dossierView.hidden = false;

    dossierIndexEl.textContent = `${index + 1} / ${PLACES.length}`;
    dossierKickerEl.textContent = place.isCapital
      ? `${place.type} · National Seat`
      : place.isRegionalCapital
        ? `${place.type} · Region ${place.regionNumber} Capital`
        : `${place.type} · Region ${place.regionNumber}`;
    dossierNameEl.textContent = place.name;
    dossierSummaryEl.textContent = place.summary;
    dossierCountyEl.textContent = place.county;
    dossierCharterEl.textContent = place.charterNote;
    dossierRegionEl.textContent = `Region ${place.regionNumber} (${place.regionName})`;
    dossierCoordsEl.textContent = place.coordsDisplay;
    dossierGeographyEl.textContent = place.geography;
    dossierHistoryEl.textContent = place.history;

    dossierLandmarksEl.innerHTML = "";
    place.landmarks.forEach((item) => {
      const li = document.createElement("li");
      li.textContent = item;
      dossierLandmarksEl.appendChild(li);
    });

    const visibleIds = new Set(getFilteredPlaces().map((p) => p.id));
    visibleIds.add(id);
    updateMarkerStates(visibleIds);

    if (options.fly) {
      map.flyTo([place.lat, place.lng], options.zoom || 10, { duration: 0.85 });
    }
  }

  function closeDossier(resetView = false) {
    state.selectedId = null;
    dossierView.hidden = true;
    directoryView.hidden = false;
    renderPlacesList();
    if (resetView) {
      fitPlaces(getFilteredPlaces(), true);
    }
  }

  // =========================================================================
  // 4. CARICOM Territory Bar & Toast
  // =========================================================================
  let toastTimer = null;

  function showToast(message) {
    if (!toastEl || !toastTextEl) return;
    toastTextEl.textContent = message;
    toastEl.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.hidden = true;
    }, 4500);
  }

  DATA.territories.forEach((territory) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = `territory-${territory.id}`;
    btn.className = `territory-btn ${
      territory.status === "active" ? "is-active" : "is-planned"
    }`;
    btn.textContent = territory.name;
    if (territory.status === "active") {
      btn.setAttribute("aria-current", "page");
    }

    btn.addEventListener("click", () => {
      if (territory.status === "active") {
        closeDossier(true);
      } else {
        showToast(
          `${territory.name} is planned for a future CARICOM volume. Currently exploring Volume I: Guyana.`
        );
      }
    });

    li.appendChild(btn);
    territoryListEl.appendChild(li);
  });

  if (toastCloseBtn) {
    toastCloseBtn.addEventListener("click", () => {
      toastEl.hidden = true;
    });
  }

  // =========================================================================
  // 5. Event Listeners & Theme Persistence
  // =========================================================================
  const STORAGE_KEY = "visual-history-theme";
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)");

  function applyTheme(theme) {
    state.theme = theme === "dark" ? "dark" : "light";
    root.setAttribute("data-theme", state.theme);
    if (themeToggle && themeLabel) {
      themeToggle.setAttribute("aria-pressed", String(state.theme === "dark"));
      themeLabel.textContent = state.theme === "dark" ? "Daylight" : "Darkroom";
    }
    syncBasemap();
  }

  let savedTheme = null;
  try {
    savedTheme = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    savedTheme = null;
  }
  applyTheme(savedTheme || (prefersDark.matches ? "dark" : "light"));

  if (themeToggle) {
    themeToggle.addEventListener("click", () => {
      const next = state.theme === "dark" ? "light" : "dark";
      applyTheme(next);
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // Ignore storage errors
      }
    });
  }

  countyButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      state.county = btn.dataset.county;
      countyButtons.forEach((b) => {
        const active = b === btn;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-pressed", String(active));
      });
      renderPlacesList();
      fitPlaces(getFilteredPlaces(), true);
    });
  });

  if (searchInput) {
    searchInput.addEventListener("input", () => {
      state.query = searchInput.value;
      renderPlacesList();
    });
  }

  if (dossierBackBtn) {
    dossierBackBtn.addEventListener("click", () => closeDossier(false));
  }

  if (dossierPrevBtn) {
    dossierPrevBtn.addEventListener("click", () => {
      const idx = PLACES.findIndex((p) => p.id === state.selectedId);
      const prev = PLACES[(idx - 1 + PLACES.length) % PLACES.length];
      selectPlace(prev.id, { fly: true, zoom: 10 });
    });
  }

  if (dossierNextBtn) {
    dossierNextBtn.addEventListener("click", () => {
      const idx = PLACES.findIndex((p) => p.id === state.selectedId);
      const next = PLACES[(idx + 1) % PLACES.length];
      selectPlace(next.id, { fly: true, zoom: 10 });
    });
  }

  if (dossierZoomBtn) {
    dossierZoomBtn.addEventListener("click", () => {
      const place = PLACES.find((p) => p.id === state.selectedId);
      if (place) {
        map.flyTo([place.lat, place.lng], 13, { duration: 0.85 });
      }
    });
  }

  if (dossierResetBtn) {
    dossierResetBtn.addEventListener("click", () => fitPlaces(PLACES, true));
  }

  basemapButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      state.basemap = btn.dataset.basemap;
      syncBasemap();
    });
  });

  if (toggleLabelsBtn) {
    toggleLabelsBtn.addEventListener("click", () => {
      state.showLabels = !state.showLabels;
      mapEl.classList.toggle("labels-hidden", !state.showLabels);
      toggleLabelsBtn.classList.toggle("is-active", state.showLabels);
      toggleLabelsBtn.setAttribute("aria-pressed", String(state.showLabels));
    });
  }

  if (resetMapBtn) {
    resetMapBtn.addEventListener("click", () => {
      closeDossier(false);
      fitPlaces(getFilteredPlaces(), true);
    });
  }

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.selectedId) {
      closeDossier(false);
    }
  });

  // Initial Render & Fit
  renderPlacesList();
  fitPlaces(PLACES, false);
})();
