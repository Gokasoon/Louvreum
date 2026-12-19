/* ==========================================================================
   Louvreum — Jeu quotidien inspiré d'Anthropeum sur les collections du Louvre
   ========================================================================== */

(() => {
  "use strict";

  const ARTWORKS = Array.isArray(window.LOUVRE_ARTWORKS) ? window.LOUVRE_ARTWORKS : [];
  const ARTWORK_BY_ID = new Map(ARTWORKS.map((w) => [w.id, w]));
  const PALACE_ARTWORKS = (() => {
    if (!window.LouvrePlan) return [];
    const list = [];
    for (const w of ARTWORKS) {
      const parsed = window.LouvrePlan.parseLouvreRoom(w.rm);
      if (parsed) {
        w._room = parsed;
        list.push(w);
      }
    }
    return list;
  })();
  const ROUNDS_PER_GAME = 10;
  const SLIDER_MAX = 54; // 0 = XXXVe s. av. J.-C. ... 34 = Ier s. av. J.-C., 35 = Ier s., 53 = XIXe s., 54 = XXe s.
  const DEFAULT_VIEW = { center: [35, 22], zoom: 2.5 };

  const TILES = {
    light: {
      url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
      maxNativeZoom: 13,
      attr: "Tiles &copy; Esri — Esri, DeLorme, NAVTEQ",
    },
    dark: {
      url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
      maxNativeZoom: 13,
      attr: "Tiles &copy; Esri — Esri, HERE, Garmin, OpenStreetMap",
    },
    physical: {
      url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Physical_Map/MapServer/tile/{z}/{y}/{x}",
      maxNativeZoom: 8,
      attr: "Tiles &copy; Esri — US National Park Service",
    },
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  // Storage wrapper (safe in private mode / file://)
  const store = {
    get(key) {
      try { return localStorage.getItem(key); } catch { return null; }
    },
    set(key, val) {
      try { localStorage.setItem(key, val); } catch { /* ignore */ }
    },
    getJSON(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch {
        return fallback;
      }
    },
    setJSON(key, val) {
      try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* ignore */ }
    },
  };

  // Game state
  let mode = "daily"; // "daily" | "free" | "visitor" | "curator"
  let freeDept = null; // null = all departments, or exact w.dept string
  let isDailyReplay = false;
  let session = [];
  let roundIdx = 0;
  let results = [];
  let canGuess = false;
  let currentGuess = null;       // { lat, lng }
  let currentLouvreGuess = null; // { wing, floor, x, y }
  let activeMapTab = "world";    // "world" | "louvre" (for curator mode)
  let currentImgUrl = "";

  // Leaflet & Louvre plan state
  let map = null;
  let tileLayer = null;
  let mapStyle = store.get("louvreum:mapStyle") === "physical" ? "physical" : "minimal";
  let guessMarker = null;
  let targetMarker = null;
  let linkLine = null;
  let louvreMapWidget = null;

  const usesWorld = (m) => m !== "visitor";
  const usesLouvre = (m) => m === "visitor" || m === "curator";
  const usesTime = (m) => m !== "visitor";

  const DEPT_META = {
    "Antiquités égyptiennes": { short: "Antiquités égyptiennes", icon: "⚱️" },
    "Antiquités orientales": { short: "Antiquités orientales", icon: "🗿" },
    "Antiquités grecques, étrusques et romaines": { short: "Grèce, Étrurie & Rome", icon: "🏺" },
    "Arts de l'Islam": { short: "Arts de l'Islam", icon: "🌙" },
    "Arts de Byzance et chrétientés en Orient": { short: "Arts de Byzance", icon: "✨" },
    "Peintures": { short: "Peintures", icon: "🎨" },
    "Sculptures": { short: "Sculptures", icon: "🪨" },
    "Objets d'art": { short: "Objets d'art", icon: "👑" },
  };

  function deptShortName(d) {
    return (DEPT_META[d] && DEPT_META[d].short) || d;
  }

  function modeDisplayName(m) {
    if (m === "daily") return "Défi du jour";
    if (m === "visitor") return "Mode Visiteur";
    if (m === "curator") return "Mode Conservateur";
    return freeDept ? `100 % ${deptShortName(freeDept)}` : "Partie libre";
  }

  /* -------------------- Theme -------------------- */
  function getTheme() {
    const saved = store.get("louvreum:theme");
    if (saved === "dark" || saved === "light") return saved;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function currentTileSpec() {
    if (mapStyle === "physical") return TILES.physical;
    return TILES[getTheme()];
  }

  function applyMapTiles() {
    if (!map) return;
    if (tileLayer) map.removeLayer(tileLayer);
    const spec = currentTileSpec();
    tileLayer = L.tileLayer(spec.url, {
      maxZoom: 10,
      maxNativeZoom: spec.maxNativeZoom,
      attribution: spec.attr,
    }).addTo(map);
    const btn = $("btnMapStyle");
    if (btn) {
      btn.textContent = mapStyle === "physical" ? "Carte" : "Relief";
      btn.title = mapStyle === "physical" ? "Passer en carte minimaliste" : "Passer en carte relief sans noms";
    }
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    store.set("louvreum:theme", theme);
    const meta = $("metaThemeColor");
    if (meta) meta.setAttribute("content", theme === "dark" ? "#161310" : "#f5efe4");
    applyMapTiles();
  }

  /* -------------------- Dates & Daily PRNG -------------------- */
  function getDayInfo() {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth() + 1;
    const d = now.getDate();
    const key = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const shortDate = `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
    const dayIndex = Math.floor(Date.UTC(y, m - 1, d) / 86400000);
    const label = now.toLocaleDateString("fr-FR", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    return { key, shortDate, dayIndex, label: label.charAt(0).toUpperCase() + label.slice(1) };
  }

  function getDayInfoForKey(dayKey) {
    const parts = String(dayKey || "").split("-").map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return getDayInfo();
    const [y, m, d] = parts;
    const dt = new Date(y, m - 1, d);
    const shortDate = `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
    const dayIndex = Math.floor(Date.UTC(y, m - 1, d) / 86400000);
    const label = dt.toLocaleDateString("fr-FR", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    return { key: dayKey, shortDate, dayIndex, label: label.charAt(0).toUpperCase() + label.slice(1) };
  }

  function dayIndexFromKey(dayKey) {
    const parts = String(dayKey || "").split("-").map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return null;
    return Math.floor(Date.UTC(parts[0], parts[1] - 1, parts[2]) / 86400000);
  }

  function activeProfileStreak(profile) {
    if (!profile || !profile.current_streak) return 0;
    const lastIdx = dayIndexFromKey(profile.last_daily_key);
    if (lastIdx === null) return 0;
    return getDayInfo().dayIndex - lastIdx <= 1 ? profile.current_streak : 0;
  }

  function activeLocalStreak(localStats) {
    if (!localStats || !localStats.streak) return 0;
    if (typeof localStats.lastDayIdx !== "number") return 0;
    return getDayInfo().dayIndex - localStats.lastDayIdx <= 1 ? localStats.streak : 0;
  }

  function hasCompletedDailyToday(dayKey) {
    const officialToday = cloudTodayRecord && cloudTodayRecord.day_key === dayKey;
    const localToday = Boolean(store.getJSON(`louvreum:daily:${dayKey}`, null));
    return Boolean(officialToday || localToday);
  }

  function mulberry32(seed) {
    let a = seed | 0;
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const DAILY_EPOCH_DAY = 20806; // 2026-12-19

  function pickDailySet(dayIndex) {
    if (ARTWORKS.length <= ROUNDS_PER_GAME) return [...ARTWORKS];
    const totalChunks = Math.floor(ARTWORKS.length / ROUNDS_PER_GAME);
    const relDay = Math.max(0, dayIndex - DAILY_EPOCH_DAY);
    const cycle = Math.floor(relDay / totalChunks);
    const chunkIdx = relDay % totalChunks;

    if (cycle === 0) {
      // Cycle 0 uses the pre-stratified order generated by build_dataset.py so every day is balanced across all 8 departments
      return ARTWORKS.slice(chunkIdx * ROUNDS_PER_GAME, (chunkIdx + 1) * ROUNDS_PER_GAME);
    }
    // Subsequent cycles shuffle deterministically within each department and interleave round-robin
    const rng = mulberry32(cycle * 7919 + 137);
    const byDept = new Map();
    for (const w of ARTWORKS) {
      const list = byDept.get(w.dept) || [];
      list.push(w);
      byDept.set(w.dept, list);
    }
    const buckets = [...byDept.values()].map((list) => {
      const arr = [...list];
      for (let k = arr.length - 1; k > 0; k--) {
        const j = Math.floor(rng() * (k + 1));
        [arr[k], arr[j]] = [arr[j], arr[k]];
      }
      return arr;
    });
    for (let k = buckets.length - 1; k > 0; k--) {
      const j = Math.floor(rng() * (k + 1));
      [buckets[k], buckets[j]] = [buckets[j], buckets[k]];
    }
    const interleaved = [];
    let added = true;
    while (added) {
      added = false;
      for (const b of buckets) {
        if (b.length) {
          interleaved.push(b.pop());
          added = true;
        }
      }
    }
    return interleaved.slice(chunkIdx * ROUNDS_PER_GAME, (chunkIdx + 1) * ROUNDS_PER_GAME);
  }

  function pickFreeSet(dept = null) {
    if (dept) {
      const pool = ARTWORKS.filter((w) => w.dept === dept).sort(() => Math.random() - 0.5);
      return pool.slice(0, ROUNDS_PER_GAME);
    }
    // Stratified random draw so all-departments free mode feels varied
    const byDept = new Map();
    for (const w of ARTWORKS) {
      const list = byDept.get(w.dept) || [];
      list.push(w);
      byDept.set(w.dept, list);
    }
    const picked = [];
    const usedIds = new Set();
    const depts = [...byDept.keys()].sort(() => Math.random() - 0.5);
    for (const d of depts) {
      const list = byDept.get(d);
      const item = list[Math.floor(Math.random() * list.length)];
      if (item && !usedIds.has(item.id)) {
        usedIds.add(item.id);
        picked.push(item);
      }
      if (picked.length >= ROUNDS_PER_GAME) break;
    }
    const rest = ARTWORKS.filter((w) => !usedIds.has(w.id)).sort(() => Math.random() - 0.5);
    while (picked.length < ROUNDS_PER_GAME && rest.length > 0) {
      picked.push(rest.pop());
    }
    return picked.sort(() => Math.random() - 0.5);
  }

  function pickPalaceSet() {
    // Stratified draw across Richelieu, Sully & Denon so every round tours all 3 wings
    const byWing = { Richelieu: [], Sully: [], Denon: [] };
    for (const w of PALACE_ARTWORKS) {
      if (byWing[w._room.wing]) byWing[w._room.wing].push(w);
    }
    Object.values(byWing).forEach((arr) => arr.sort(() => Math.random() - 0.5));
    const wingKeys = ["Richelieu", "Sully", "Denon"].sort(() => Math.random() - 0.5);
    const picked = [];
    const usedIds = new Set();
    let wi = 0;
    while (picked.length < ROUNDS_PER_GAME) {
      let added = false;
      for (let k = 0; k < wingKeys.length && picked.length < ROUNDS_PER_GAME; k++) {
        const key = wingKeys[(wi + k) % wingKeys.length];
        const candidate = byWing[key].pop();
        if (candidate && !usedIds.has(candidate.id)) {
          usedIds.add(candidate.id);
          picked.push(candidate);
          added = true;
        }
      }
      wi++;
      if (!added) break;
    }
    return picked.sort(() => Math.random() - 0.5);
  }

  /* -------------------- Centuries & Scoring -------------------- */
  function toRoman(n) {
    const map = [[10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
    let out = "";
    let v = n;
    for (const [num, sym] of map) {
      while (v >= num) {
        out += sym;
        v -= num;
      }
    }
    return out;
  }

  function centuryInfo(k) {
    if (k < 35) {
      const n = 35 - k; // 35..1 BCE
      return { n, bce: true, start: -n * 100, end: -(n - 1) * 100 - 1 };
    }
    const n = k - 34; // 1..20 CE
    return { n, bce: false, start: (n - 1) * 100 + 1, end: n * 100 };
  }

  function centuryOfYear(year) {
    if (year < 0) {
      const n = Math.ceil(-year / 100);
      return Math.max(0, Math.min(34, 35 - n));
    }
    const n = Math.ceil(Math.max(1, year) / 100);
    return Math.max(35, Math.min(SLIDER_MAX, 34 + n));
  }

  function formatCentury(k, withRange = false) {
    const c = centuryInfo(k);
    const ord = c.n === 1 ? "Ier" : `${toRoman(c.n)}e`;
    let text = `${ord} siècle${c.bce ? " av. J.-C." : ""}`;
    if (withRange) {
      if (c.bce) {
        text += ` (${Math.abs(c.start)}–${Math.abs(c.end)} av. J.-C.)`;
      } else {
        text += ` (${c.start}–${c.end})`;
      }
    }
    return text;
  }

  function haversineKm(lat1, lng1, lat2, lng2) {
    const toRad = Math.PI / 180;
    const dLat = (lat2 - lat1) * toRad;
    const dLng = (lng2 - lng1) * toRad;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2;
    return 12742 * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  function calcGeoScore(distKm, maxPts = 2500) {
    if (distKm <= 50) return maxPts;
    return Math.round(maxPts * Math.exp(-(distKm - 50) / 1400));
  }

  function calcTimeScore(centDiff, maxPts = 2500) {
    if (centDiff === 0) return maxPts;
    return Math.round(maxPts * Math.exp(-centDiff / 3.2));
  }

  function scoreTier(pts, maxPts) {
    const ratio = pts / maxPts;
    if (ratio >= 0.80) return { cls: "great", emoji: "🟩" };
    if (ratio >= 0.50) return { cls: "good", emoji: "🟨" };
    if (ratio >= 0.22) return { cls: "mid", emoji: "🟧" };
    return { cls: "low", emoji: "🟥" };
  }

  function rankTitle(total) {
    if (total >= 43000) return "Conservateur général du Louvre";
    if (total >= 36000) return "Conservateur en chef";
    if (total >= 29000) return "Historien de l'art aguerri";
    if (total >= 21000) return "Amateur éclairé";
    if (total >= 13000) return "Voyageur curieux";
    return "Première visite au musée";
  }

  /* -------------------- Leaflet Map -------------------- */
  function ensureMap() {
    if (map) {
      setTimeout(() => map.invalidateSize(), 60);
      return;
    }
    if (typeof L === "undefined") {
      $("map").innerHTML =
        '<div style="padding:24px;text-align:center;color:var(--muted)">La carte interactive nécessite une connexion Internet pour charger Leaflet.</div>';
      return;
    }

    map = L.map("map", {
      center: DEFAULT_VIEW.center,
      zoom: DEFAULT_VIEW.zoom,
      minZoom: 1.5,
      maxZoom: 10,
      zoomSnap: 0.5,
      worldCopyJump: true,
      maxBounds: [[-75, -180], [82, 180]],
      maxBoundsViscosity: 0.85,
      attributionControl: true,
    });

    applyMapTiles();

    map.on("click", (e) => {
      if (!canGuess) return;
      const lat = Math.max(-85, Math.min(85, e.latlng.lat));
      let lng = ((e.latlng.lng + 180) % 360 + 360) % 360 - 180;
      currentGuess = { lat, lng };
      placeGuessPin(lat, lng);
      updateMapHintsAndValidate();
    });
  }

  function ensureLouvreMap() {
    if (louvreMapWidget || !window.LouvrePlan) return;
    louvreMapWidget = window.LouvrePlan.createLouvreMap($("louvreMap"), (g) => {
      if (!canGuess) return;
      currentLouvreGuess = g;
      updateMapHintsAndValidate();
    });
  }

  function setActiveMapTab(tab) {
    activeMapTab = tab;
    const isWorld = tab === "world";
    $("tabWorldMap").classList.toggle("active", isWorld);
    $("tabWorldMap").setAttribute("aria-selected", String(isWorld));
    $("tabLouvreMap").classList.toggle("active", !isWorld);
    $("tabLouvreMap").setAttribute("aria-selected", String(!isWorld));
    $("worldMapWrap").classList.toggle("hide", !isWorld);
    $("louvreMapWrap").classList.toggle("hide", isWorld);
    if (isWorld && map) {
      setTimeout(() => map.invalidateSize(), 40);
    }
    updateMapHintsAndValidate();
  }

  function updateMapHintsAndValidate() {
    const wBadge = $("tabWorldBadge");
    const lBadge = $("tabLouvreBadge");
    if (wBadge) {
      wBadge.textContent = currentGuess ? "✓" : "○";
      wBadge.classList.toggle("done", Boolean(currentGuess));
    }
    if (lBadge) {
      lBadge.textContent = currentLouvreGuess ? "✓" : "○";
      lBadge.classList.toggle("done", Boolean(currentLouvreGuess));
    }

    const showingLouvre = mode === "visitor" || (mode === "curator" && activeMapTab === "louvre");
    if (canGuess) {
      if (showingLouvre) {
        $("mapPromptLabel").textContent = "Où cette œuvre est-elle exposée au Louvre ?";
        $("mapHint").textContent = currentLouvreGuess
          ? `Secteur sélectionné · Aile ${currentLouvreGuess.wing} (${window.LouvrePlan.floorLabel(currentLouvreGuess.floor)})`
          : "Choisissez un étage puis cliquez sur un secteur clair";
      } else {
        $("mapPromptLabel").textContent = "Où cette œuvre a-t-elle été créée ?";
        $("mapHint").textContent = currentGuess
          ? "Repère posé — cliquez ailleurs pour ajuster"
          : "Cliquez sur la carte pour poser votre repère";
      }

      let ready = false;
      let btnLabel = "Valider ma réponse";
      if (mode === "visitor") {
        ready = Boolean(currentLouvreGuess);
      } else if (mode === "curator") {
        ready = Boolean(currentGuess && currentLouvreGuess);
        if (currentGuess && !currentLouvreGuess) btnLabel = "Placez aussi votre repère sur le Plan du Louvre";
        else if (!currentGuess && currentLouvreGuess) btnLabel = "Placez aussi votre repère sur la Carte du monde";
      } else {
        ready = Boolean(currentGuess);
      }
      $("btnValidate").disabled = !ready;
      $("btnValidate").textContent = btnLabel;
    } else if (results[roundIdx]) {
      const w = results[roundIdx].work;
      if (showingLouvre && w._room) {
        $("mapPromptLabel").textContent = "Emplacement réel au Louvre";
        $("mapHint").textContent = w._room.label;
      } else {
        $("mapPromptLabel").textContent = "Lieu de création réel";
        $("mapHint").textContent = w.p;
      }
    }
  }

  function makePinIcon(className, size) {
    return L.divIcon({
      className: "",
      html: `<div class="${className}"></div>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
    });
  }

  function placeGuessPin(lat, lng) {
    if (!map) return;
    if (guessMarker) {
      guessMarker.setLatLng([lat, lng]);
    } else {
      guessMarker = L.marker([lat, lng], {
        icon: makePinIcon("pin-guess", 18),
        zIndexOffset: 200,
      }).addTo(map);
    }
  }

  function clearMapLayers() {
    if (!map) return;
    if (guessMarker) { map.removeLayer(guessMarker); guessMarker = null; }
    if (targetMarker) { map.removeLayer(targetMarker); targetMarker = null; }
    if (linkLine) { map.removeLayer(linkLine); linkLine = null; }
    map.setView(DEFAULT_VIEW.center, DEFAULT_VIEW.zoom, { animate: false });
  }

  /* -------------------- Timeline Ticks -------------------- */
  function buildEraTicks() {
    const container = $("eraTicks");
    container.innerHTML = "";
    const marks = [
      { pos: 4.5, label: "-3000" },
      { pos: 14.5, label: "-2000" },
      { pos: 24.5, label: "-1000" },
      { pos: 34.5, label: "An 0" },
      { pos: 44.5, label: "1000" },
      { pos: 53.5, label: "1900" },
    ];
    for (const m of marks) {
      const el = document.createElement("div");
      el.className = "etk";
      el.style.left = `${(m.pos / SLIDER_MAX) * 100}%`;
      el.innerHTML = `<i></i>${m.label}`;
      container.appendChild(el);
    }
  }

  function updateEraLabel() {
    const val = Number($("eraSlider").value);
    $("eraDisplay").textContent = formatCentury(val, true);
  }

  /* -------------------- Views & Navigation -------------------- */
  function showView(name) {
    $("viewIntro").classList.toggle("hide", name !== "intro");
    $("viewGame").classList.toggle("hide", name !== "game");
    $("viewEnd").classList.toggle("hide", name !== "end");
  }

  // Cloud state
  let cloudTodayRecord = null;
  let lastEndTotal = null;
  let pwSignupMode = false;
  let isSyncingCloud = false;
  let triedAutoUsernameFor = null;
  let profileHistoryCache = new Map();
  let lastFocusedBeforeModal = null;

  const MODAL_IDS = ["lightboxModal", "helpModal", "authModal", "leaderboardModal", "freeModeModal", "privacyModal"];

  function isAnyModalOpen() {
    return MODAL_IDS.some((id) => !$(id).classList.contains("hide"));
  }

  function openModalEl(modalEl, preferredFocusEl = null) {
    if (!isAnyModalOpen() && document.activeElement instanceof HTMLElement) {
      lastFocusedBeforeModal = document.activeElement;
    }
    modalEl.classList.remove("hide");
    requestAnimationFrame(() => {
      const target =
        (preferredFocusEl && !preferredFocusEl.classList.contains("hide") && !preferredFocusEl.closest(".hide")
          ? preferredFocusEl
          : null) ||
        [...modalEl.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
          .find((el) => !el.closest(".hide") && el.offsetParent !== null);
      if (target && typeof target.focus === "function") {
        target.focus({ preventScroll: true });
      }
    });
  }

  function closeModalEl(modalEl) {
    if (modalEl.classList.contains("hide")) return;
    modalEl.classList.add("hide");
    if (!isAnyModalOpen() && lastFocusedBeforeModal && document.contains(lastFocusedBeforeModal)) {
      const prev = lastFocusedBeforeModal;
      lastFocusedBeforeModal = null;
      if (typeof prev.focus === "function") prev.focus({ preventScroll: true });
    }
  }

  function renderIntro() {
    const day = getDayInfo();
    const localStats = store.getJSON("louvreum:stats", { streak: 0, lastDayIdx: null, best: 0, games: 0 });
    const localToday = store.getJSON(`louvreum:daily:${day.key}`, null);
    const cloud = window.LouvreumCloud;
    const profile = cloud ? cloud.getProfile() : null;

    $("dailyDateLabel").textContent = day.label;
    $("statCollection").textContent = ARTWORKS.length.toLocaleString("fr-FR");
    $("statDepts").textContent = new Set(ARTWORKS.map((w) => w.dept)).size;
    if ($("palacePoolLabel")) {
      $("palacePoolLabel").textContent = `${PALACE_ARTWORKS.length} œuvres exposées · Richelieu, Sully, Denon`;
    }

    const displayStreak = profile ? activeProfileStreak(profile) : activeLocalStreak(localStats);
    const displayBest = profile ? Math.max(profile.best_score || 0, localStats.best || 0) : (localStats.best || 0);
    $("statStreak").textContent = displayStreak;
    $("statBest").textContent = displayBest ? displayBest.toLocaleString("fr-FR") : "—";

    const officialToday = cloudTodayRecord && cloudTodayRecord.day_key === day.key ? cloudTodayRecord : null;
    const inProgress = store.getJSON(`louvreum:inProgress:${day.key}`, null);
    const hasInProgress = Boolean(
      !officialToday && !localToday && inProgress && inProgress.dayKey === day.key &&
      Array.isArray(inProgress.rounds) && inProgress.rounds.length > 0 && inProgress.rounds.length < ROUNDS_PER_GAME
    );
    const reviewable = officialToday || (localToday && Array.isArray(localToday.rounds) && localToday.rounds.length > 0 ? localToday : null);
    $("btnReviewDaily").classList.toggle("hide", !reviewable);

    if (officialToday) {
      $("dailyStatus").innerHTML =
        `Défi du jour enregistré : <strong>${officialToday.total_score.toLocaleString("fr-FR")} / 50 000 pts</strong> (synchronisé sur votre compte).`;
      $("btnPlayDaily").textContent = "Rejouer (hors classement)";
    } else if (localToday) {
      $("dailyStatus").innerHTML =
        `Vous avez déjà terminé le défi du jour avec <strong>${localToday.total.toLocaleString("fr-FR")} / 50 000 pts</strong>.`;
      $("btnPlayDaily").textContent = "Rejouer le défi du jour";
    } else if (hasInProgress) {
      $("dailyStatus").innerHTML =
        `Défi du jour en cours : <strong>${inProgress.rounds.length} / ${ROUNDS_PER_GAME} œuvres</strong> déjà jouées.`;
      $("btnPlayDaily").textContent = `Reprendre le défi du jour (${inProgress.rounds.length + 1}/10)`;
    } else {
      $("dailyStatus").textContent = "10 œuvres identiques pour tous les joueurs aujourd'hui.";
      $("btnPlayDaily").textContent = "Jouer le défi du jour";
    }

    $("topbarProgress").textContent = "";
    showView("intro");
  }

  /* -------------------- Game Flow -------------------- */
  function startGame(selectedMode, dept = null) {
    if (ARTWORKS.length === 0) {
      alert("Aucune œuvre chargée dans data/artworks.js.");
      return;
    }
    mode = selectedMode;
    freeDept = mode === "free" ? dept : null;
    isDailyReplay = mode === "daily" && hasCompletedDailyToday(getDayInfo().key);
    if (mode === "daily") {
      session = pickDailySet(getDayInfo().dayIndex);
    } else if (mode === "visitor" || mode === "curator") {
      if (PALACE_ARTWORKS.length < ROUNDS_PER_GAME) {
        alert("Pas assez d'œuvres exposées avec salle renseignée.");
        return;
      }
      session = pickPalaceSet();
    } else {
      session = pickFreeSet(freeDept);
    }

    roundIdx = 0;
    results = [];

    // Resume an in-progress Daily challenge only if not already completed today
    if (mode === "daily" && !isDailyReplay) {
      const day = getDayInfo();
      const saved = store.getJSON(`louvreum:inProgress:${day.key}`, null);
      if (saved && saved.dayKey === day.key && Array.isArray(saved.rounds) && saved.rounds.length > 0 && saved.rounds.length < session.length) {
        const restored = [];
        let ok = true;
        for (let k = 0; k < saved.rounds.length; k++) {
          const sr = saved.rounds[k];
          const expectedWork = session[k];
          if (!expectedWork || sr.id !== expectedWork.id) { ok = false; break; }
          restored.push({
            work: expectedWork,
            guess: null,
            louvreGuess: null,
            louvreRes: { pts: 0, distM: 0, floorDiff: 0, sameWing: false },
            guessCent: 35,
            trueCent: centuryOfYear(expectedWork.y),
            distKm: sr.d || 0,
            centDiff: sr.e || 0,
            geoPts: sr.g || 0,
            louvrePts: 0,
            timePts: sr.t || 0,
            maxGeo: 2500,
            maxLouvre: 0,
            maxTime: 2500,
            total: sr.s || 0,
          });
        }
        if (ok && restored.length > 0) {
          results = restored;
          roundIdx = restored.length;
        }
      }
    }

    showView("game");

    // Configure visible widgets for this mode
    $("mapModeTabs").classList.toggle("hide", mode !== "curator");
    $("timelineControls").classList.toggle("hide", !usesTime(mode));

    if (usesWorld(mode)) ensureMap();
    if (usesLouvre(mode)) ensureLouvreMap();
    if (usesTime(mode)) buildEraTicks();

    // Configure score pills layout
    const pillsGrid = $("scorePillsGrid");
    pillsGrid.classList.remove("pills-2", "pills-4");
    if (mode === "visitor") pillsGrid.classList.add("pills-2");
    if (mode === "curator") pillsGrid.classList.add("pills-4");
    $("pillGeo").classList.toggle("hide", !usesWorld(mode));
    $("pillLouvre").classList.toggle("hide", !usesLouvre(mode));
    $("pillTime").classList.toggle("hide", !usesTime(mode));

    renderRoundDots();
    loadRound();
  }

  function renderRoundDots() {
    const el = $("roundDots");
    el.innerHTML = "";
    for (let i = 0; i < session.length; i++) {
      const dot = document.createElement("span");
      dot.className = "rdot";
      if (i < results.length) {
        dot.classList.add(scoreTier(results[i].total, 5000).cls);
      } else if (i === roundIdx) {
        dot.classList.add("active");
      }
      el.appendChild(dot);
    }
  }

  function updateTopbarProgress() {
    const sum = results.reduce((acc, r) => acc + r.total, 0);
    const label = modeDisplayName(mode);
    $("topbarProgress").innerHTML =
      `<span class="hide-xs">${label} · </span><strong>${roundIdx + 1}/${session.length}</strong> · ${sum.toLocaleString("fr-FR")} pts`;
  }

  function loadArtworkImage(url, expectedRound) {
    const img = $("artworkImg");
    const loader = $("imgLoader");
    const zoomBtn = $("btnZoom");

    currentImgUrl = url;
    img.classList.add("hide");
    zoomBtn.classList.add("hide");
    loader.classList.remove("hide");
    loader.textContent = "Chargement de l'œuvre…";

    const probe = new Image();
    probe.referrerPolicy = "no-referrer";
    probe.onload = () => {
      if (expectedRound !== roundIdx) return;
      img.src = url;
      img.classList.remove("hide");
      loader.classList.add("hide");
      zoomBtn.classList.remove("hide");
    };
    probe.onerror = () => {
      if (expectedRound !== roundIdx) return;
      loader.innerHTML =
        'Impossible de charger l\'image. <button type="button" class="btn btn-secondary" style="margin-top:10px;padding:6px 12px;font-size:13px" id="btnRetryImg">Réessayer</button>';
      const retryBtn = $("btnRetryImg");
      if (retryBtn) {
        retryBtn.onclick = (ev) => {
          ev.stopPropagation();
          loadArtworkImage(url + (url.includes("?") ? "&" : "?") + "t=" + Date.now(), expectedRound);
        };
      }
    };
    probe.src = url;
  }

  function loadRound() {
    const w = session[roundIdx];
    canGuess = true;
    currentGuess = null;
    currentLouvreGuess = null;

    if (usesWorld(mode)) {
      clearMapLayers();
    }
    if (usesLouvre(mode) && louvreMapWidget) {
      louvreMapWidget.reset();
    }

    if (mode === "visitor") {
      $("worldMapWrap").classList.add("hide");
      $("louvreMapWrap").classList.remove("hide");
      activeMapTab = "louvre";
    } else if (mode === "curator") {
      setActiveMapTab("world");
    } else {
      $("worldMapWrap").classList.remove("hide");
      $("louvreMapWrap").classList.add("hide");
      activeMapTab = "world";
      if (map) setTimeout(() => map.invalidateSize(), 50);
    }

    // Artwork & materials + quietly preload next round's image for 0ms transitions
    loadArtworkImage(w.img, roundIdx);
    if (roundIdx + 1 < session.length) {
      const pre = new Image();
      pre.referrerPolicy = "no-referrer";
      pre.src = session[roundIdx + 1].img;
    }
    $("materialsText").textContent = w.mat || "Non précisé";
    $("cartelBlock").classList.add("hide");

    // Timeline reset (around year 1 / 1st c. CE)
    if (usesTime(mode)) {
      const slider = $("eraSlider");
      slider.disabled = false;
      slider.value = 35;
      $("btnEraMinus").disabled = false;
      $("btnEraPlus").disabled = false;
      $("eraTargetMarker").classList.add("hide");
      updateEraLabel();
    }

    // Buttons & result banner
    $("btnValidate").classList.remove("hide");
    $("btnNext").classList.add("hide");
    $("resultBanner").classList.add("hide");
    updateMapHintsAndValidate();

    renderRoundDots();
    updateTopbarProgress();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function validateGuess() {
    if (!canGuess) return;
    if (usesWorld(mode) && !currentGuess) return;
    if (usesLouvre(mode) && !currentLouvreGuess) return;
    canGuess = false;

    const w = session[roundIdx];
    const maxGeo = mode === "curator" ? 2000 : (usesWorld(mode) ? 2500 : 0);
    const maxLouvre = mode === "visitor" ? 5000 : (mode === "curator" ? 1500 : 0);
    const maxTime = mode === "curator" ? 1500 : (usesTime(mode) ? 2500 : 0);

    let distKm = 0;
    let geoPts = 0;
    if (usesWorld(mode)) {
      distKm = haversineKm(currentGuess.lat, currentGuess.lng, w.lat, w.lng);
      geoPts = calcGeoScore(distKm, maxGeo);
    }

    let louvreRes = { pts: 0, distM: 0, floorDiff: 0, sameWing: false };
    if (usesLouvre(mode) && w._room) {
      louvreRes = window.LouvrePlan.calcLouvreScore(currentLouvreGuess, w._room, maxLouvre);
    }

    let guessCent = 35;
    let trueCent = centuryOfYear(w.y);
    let centDiff = 0;
    let timePts = 0;
    if (usesTime(mode)) {
      guessCent = Number($("eraSlider").value);
      centDiff = Math.abs(guessCent - trueCent);
      timePts = calcTimeScore(centDiff, maxTime);
    }

    const total = geoPts + louvreRes.pts + timePts;

    results.push({
      work: w,
      guess: currentGuess ? { ...currentGuess } : null,
      louvreGuess: currentLouvreGuess ? { ...currentLouvreGuess } : null,
      louvreRes,
      guessCent,
      trueCent,
      distKm,
      centDiff,
      geoPts,
      louvrePts: louvreRes.pts,
      timePts,
      maxGeo,
      maxLouvre,
      maxTime,
      total,
    });

    // Reveal timeline
    if (usesTime(mode)) {
      $("eraSlider").disabled = true;
      $("btnEraMinus").disabled = true;
      $("btnEraPlus").disabled = true;
      const marker = $("eraTargetMarker");
      marker.style.left = `${(trueCent / SLIDER_MAX) * 100}%`;
      marker.title = `Époque réelle : ${formatCentury(trueCent, true)}`;
      marker.classList.remove("hide");
    }

    // Reveal World map
    if (usesWorld(mode) && map) {
      targetMarker = L.marker([w.lat, w.lng], {
        icon: makePinIcon("pin-target", 20),
        zIndexOffset: 300,
      })
        .addTo(map)
        .bindTooltip(w.p, { permanent: true, direction: "top", offset: [0, -10], className: "target-tooltip" })
        .openTooltip();

      linkLine = L.polyline(
        [[currentGuess.lat, currentGuess.lng], [w.lat, w.lng]],
        { color: "#9c331c", weight: 2.5, dashArray: "6 6", opacity: 0.85 }
      ).addTo(map);

      const bounds = L.latLngBounds([
        [currentGuess.lat, currentGuess.lng],
        [w.lat, w.lng],
      ]);
      map.fitBounds(bounds, { padding: [52, 52], maxZoom: 6, animate: true });
    }

    // Reveal Louvre floorplan
    if (usesLouvre(mode) && louvreMapWidget && w._room) {
      louvreMapWidget.reveal(w._room);
    }

    updateMapHintsAndValidate();

    // Reveal Louvre Cartel
    $("cartelDept").textContent = w.dept;
    $("cartelTitle").textContent = w.t;
    $("cartelArtist").textContent = w.a || "";
    $("cartelArtist").classList.toggle("hide", !w.a);
    $("cartelOrigin").textContent = `${w.p} · ${w.d}`;
    const isPalaceRoom = /^Salle\s+\d+/i.test(w.rm || "");
    $("cartelRoom").textContent = w.rm
      ? (isPalaceRoom ? `Exposé au Louvre : ${w.rm}` : `En dépôt : ${w.rm}`)
      : "";
    $("cartelRoom").classList.toggle("hide", !w.rm);
    $("cartelCredit").textContent = w.cr || "© Musée du Louvre";
    $("cartelLink").href = w.url;
    $("cartelBlock").classList.remove("hide");

    // Score feedback
    if (usesWorld(mode)) {
      $("resGeoDist").textContent = distKm < 10 ? "< 10 km" : `${Math.round(distKm).toLocaleString("fr-FR")} km`;
      $("resGeoPts").textContent = `+${geoPts.toLocaleString("fr-FR")} pts`;
    }
    if (usesLouvre(mode) && w._room) {
      if (louvreRes.exactZone) {
        $("resLouvreDist").textContent = "Secteur exact !";
      } else {
        const fTxt = louvreRes.floorDiff === 0 ? "bon niveau" : `${louvreRes.floorDiff} ét. d'écart`;
        $("resLouvreDist").textContent = `${louvreRes.sameWing ? w._room.wing : louvreRes.distM + " m"} · ${fTxt}`;
      }
      $("resLouvrePts").textContent = `+${louvreRes.pts.toLocaleString("fr-FR")} pts`;
    }
    if (usesTime(mode)) {
      $("resTimeDiff").textContent =
        centDiff === 0 ? "Siècle exact !" : `${centDiff} siècle${centDiff > 1 ? "s" : ""}`;
      $("resTimePts").textContent = `+${timePts.toLocaleString("fr-FR")} pts`;
    }
    $("resRoundTotal").textContent = total.toLocaleString("fr-FR");

    if (mode === "visitor" && w._room) {
      $("resCompare").textContent =
        `Votre repère : Aile ${currentLouvreGuess.wing}, Niv. ${currentLouvreGuess.floor} · Réponse : ${w._room.label} (${louvreRes.distM} m)`;
    } else if (mode === "curator" && w._room) {
      $("resCompare").textContent =
        `Louvre : ${w._room.label} · Époque : ${formatCentury(trueCent, true)} (basculez les onglets ci-dessus pour voir les deux plans)`;
    } else {
      $("resCompare").textContent =
        `Votre époque : ${formatCentury(guessCent)} · Réponse : ${formatCentury(trueCent, true)}`;
    }
    $("resultBanner").classList.remove("hide");

    // Swap buttons
    $("btnValidate").classList.add("hide");
    $("btnNext").classList.remove("hide");
    $("btnNext").textContent =
      roundIdx === session.length - 1 ? "Voir le bilan final →" : "Œuvre suivante →";

    renderRoundDots();
    updateTopbarProgress();

    // Auto-save in-progress Daily challenge (first attempt only) so refreshing never loses progress
    if (mode === "daily" && !isDailyReplay && results.length < session.length) {
      const day = getDayInfo();
      store.setJSON(`louvreum:inProgress:${day.key}`, {
        dayKey: day.key,
        rounds: results.map((r) => ({
          id: r.work.id,
          d: Math.round(r.distKm),
          e: r.centDiff,
          g: r.geoPts,
          t: r.timePts,
          s: r.total,
        })),
      });
    }
  }

  function nextRound() {
    if (roundIdx >= session.length - 1) {
      finishGame();
    } else {
      roundIdx++;
      loadRound();
    }
  }

  function buildShareText(total, customShortDate = null) {
    const day = getDayInfo();
    const header =
      mode === "daily"
        ? `🏛️ Louvreum — ${customShortDate || day.shortDate}`
        : `🏛️ Louvreum — ${modeDisplayName(mode)}`;
    const lines = [header, `Score : ${total.toLocaleString("fr-FR")} / 50 000`];
    if (usesWorld(mode)) {
      lines.push(`🗺️ ${results.map((r) => scoreTier(r.geoPts, r.maxGeo || 2500).emoji).join("")}`);
    }
    if (usesLouvre(mode)) {
      lines.push(`🏛️ ${results.map((r) => scoreTier(r.louvrePts, r.maxLouvre || 5000).emoji).join("")}`);
    }
    if (usesTime(mode)) {
      lines.push(`⏳ ${results.map((r) => scoreTier(r.timePts, r.maxTime || 2500).emoji).join("")}`);
    }
    lines.push("https://louvreum.netlify.app/");
    return lines.join("\n");
  }

  async function finishGame() {
    const total = results.reduce((acc, r) => acc + r.total, 0);
    const totalGeo = results.reduce((acc, r) => acc + r.geoPts, 0);
    const totalTime = results.reduce((acc, r) => acc + r.timePts, 0);
    const day = getDayInfo();
    lastEndTotal = mode === "daily" ? total : null;

    // Update persistent local stats (never let a daily replay overwrite official/local daily score or inflate best)
    const stats = store.getJSON("louvreum:stats", { streak: 0, lastDayIdx: null, best: 0, games: 0 });
    const compactRounds = results.map((r) => ({
      id: r.work.id,
      d: Math.round(r.distKm),
      e: r.centDiff,
      g: r.geoPts,
      t: r.timePts,
      s: r.total,
    }));

    if (!(mode === "daily" && isDailyReplay)) {
      stats.games = (stats.games || 0) + 1;
      if (total > (stats.best || 0)) stats.best = total;
      if (mode === "daily") {
        if (stats.lastDayIdx === day.dayIndex - 1) {
          stats.streak = (stats.streak || 0) + 1;
        } else if (stats.lastDayIdx !== day.dayIndex) {
          stats.streak = 1;
        }
        stats.lastDayIdx = day.dayIndex;
        store.set(`louvreum:inProgress:${day.key}`, "");
        store.setJSON(`louvreum:daily:${day.key}`, { total, date: day.key, rounds: compactRounds });
        store.setJSON(`louvreum:pendingDaily:${day.key}`, {
          dayKey: day.key,
          totalScore: total,
          geoScore: totalGeo,
          timeScore: totalTime,
          rounds: compactRounds,
        });
      }
      store.setJSON("louvreum:stats", stats);
    }

    $("endModeLabel").textContent =
      mode === "daily"
        ? (isDailyReplay ? `Défi du ${day.label} (rejeu hors classement)` : `Défi du ${day.label}`)
        : `${modeDisplayName(mode)} terminé`;
    $("endRank").textContent = rankTitle(total);
    $("endTotal").textContent = total.toLocaleString("fr-FR");
    $("btnPlayAgainFree").textContent =
      mode === "visitor" ? "Rejouer (Mode Visiteur)" :
      mode === "curator" ? "Rejouer (Mode Conservateur)" :
      (mode === "free" && freeDept) ? `Rejouer (${deptShortName(freeDept)})` :
      "Nouvelle partie libre";

    const shareText = buildShareText(total);
    $("shareGrid").textContent = shareText;
    $("shareFeedback").textContent = "";

    $("btnShare").onclick = async () => {
      try {
        await navigator.clipboard.writeText(shareText);
        $("shareFeedback").textContent = "Score copié dans le presse-papiers !";
      } catch {
        $("shareFeedback").textContent = "Sélectionnez le texte ci-dessus pour le copier.";
      }
    };

    // Build 10-artwork recap list
    const list = $("recapList");
    list.innerHTML = "";
    results.forEach((r, idx) => {
      const w = r.work;
      const item = document.createElement("div");
      item.className = "recap-item";
      let gapLine = `Écart : ${Math.round(r.distKm).toLocaleString("fr-FR")} km · ${r.centDiff === 0 ? "siècle exact" : r.centDiff + " siècle" + (r.centDiff > 1 ? "s" : "")}`;
      if (mode === "visitor" && w._room) {
        gapLine = `${w._room.label} · Écart : ${r.louvreRes.distM} m (${r.louvreRes.floorDiff === 0 ? "bon niveau" : r.louvreRes.floorDiff + " ét. d'écart"})`;
      } else if (mode === "curator" && w._room) {
        gapLine = `${Math.round(r.distKm).toLocaleString("fr-FR")} km · ${w._room.label} · ${r.centDiff === 0 ? "siècle exact" : r.centDiff + " s."}`;
      }
      item.innerHTML = `
        <img class="recap-thumb" src="${w.img}" alt="" loading="lazy" referrerpolicy="no-referrer">
        <div class="recap-info">
          <div class="recap-title">${idx + 1}. <a href="${w.url}" target="_blank" rel="noopener">${escapeHtml(w.t)}</a></div>
          <div class="recap-sub">${escapeHtml(w.dept)} · ${escapeHtml(w.p)} · ${escapeHtml(w.d)}</div>
          <div class="recap-sub">${escapeHtml(gapLine)}</div>
        </div>
        <div class="recap-score">
          <strong>${r.total.toLocaleString("fr-FR")}</strong>
          <span class="muted">/ 5 000</span>
        </div>
      `;
      list.appendChild(item);
    });

    $("topbarProgress").textContent = "";
    showView("end");
    window.scrollTo({ top: 0, behavior: "smooth" });

    // Cloud sync + distribution chart & daily leaderboard
    const commBox = $("endCommunityBox");
    if (mode === "daily" && window.LouvreumCloud && window.LouvreumCloud.isReady()) {
      commBox.classList.remove("hide");
      await syncEndScreenCommunity(day.key, total, totalGeo, totalTime, compactRounds);
    } else {
      commBox.classList.add("hide");
    }
  }

  async function openDailyReview(targetDayKey = null) {
    const today = getDayInfo();
    const requestedKey = typeof targetDayKey === "string" && targetDayKey ? targetDayKey : today.key;
    const day = requestedKey === today.key ? today : getDayInfoForKey(requestedKey);
    const cloud = window.LouvreumCloud;

    let source = null;
    if (requestedKey === today.key) {
      const official = cloudTodayRecord && cloudTodayRecord.day_key === today.key ? cloudTodayRecord : null;
      const localToday = store.getJSON(`louvreum:daily:${today.key}`, null);
      source = official || localToday;
    } else {
      const cached = profileHistoryCache.get(requestedKey);
      if (cached && Array.isArray(cached.rounds)) {
        source = cached;
      }
      if (!source && cloud && cloud.getUser()) {
        source = await cloud.getMyDailyScore(requestedKey);
      }
      if (!source) {
        source = store.getJSON(`louvreum:daily:${requestedKey}`, null);
      }
    }
    if (!source) return false;

    const savedRounds = Array.isArray(source.rounds) ? source.rounds : [];
    const total = typeof source.total_score === "number" ? source.total_score : (source.total || 0);
    mode = "daily";
    lastEndTotal = requestedKey === today.key ? total : lastEndTotal;

    // Reconstruct results from synced rounds so phone & PC show identical full recaps
    results = savedRounds
      .map((sr) => {
        const w = ARTWORK_BY_ID.get(sr.id);
        if (!w) return null;
        return {
          work: w,
          distKm: sr.d || 0,
          centDiff: sr.e || 0,
          geoPts: sr.g || 0,
          louvrePts: 0,
          timePts: sr.t || 0,
          maxGeo: 2500,
          maxLouvre: 0,
          maxTime: 2500,
          total: sr.s || 0,
        };
      })
      .filter(Boolean);

    $("endModeLabel").textContent = `Défi du ${day.label} (bilan enregistré)`;
    $("endRank").textContent = rankTitle(total);
    $("endTotal").textContent = total.toLocaleString("fr-FR");
    $("btnPlayAgainFree").textContent = "Nouvelle partie libre";

    const shareText = results.length
      ? buildShareText(total, day.shortDate)
      : `🏛️ Louvreum — ${day.shortDate}\nScore : ${total.toLocaleString("fr-FR")} / 50 000\nhttps://louvreum.netlify.app/`;
    $("shareGrid").textContent = shareText;
    $("shareFeedback").textContent = "";
    $("btnShare").onclick = async () => {
      try {
        await navigator.clipboard.writeText(shareText);
        $("shareFeedback").textContent = "Score copié dans le presse-papiers !";
      } catch {
        $("shareFeedback").textContent = "Sélectionnez le texte ci-dessus pour le copier.";
      }
    };

    const list = $("recapList");
    list.innerHTML = "";
    if (!results.length) {
      list.innerHTML = '<div class="lb-empty">Le détail manche par manche n\'était pas enregistré pour ce défi.</div>';
    }
    results.forEach((r, idx) => {
      const w = r.work;
      const item = document.createElement("div");
      item.className = "recap-item";
      const gapLine = `Écart : ${Math.round(r.distKm).toLocaleString("fr-FR")} km · ${r.centDiff === 0 ? "siècle exact" : r.centDiff + " siècle" + (r.centDiff > 1 ? "s" : "")}`;
      item.innerHTML = `
        <img class="recap-thumb" src="${w.img}" alt="" loading="lazy" referrerpolicy="no-referrer">
        <div class="recap-info">
          <div class="recap-title">${idx + 1}. <a href="${w.url}" target="_blank" rel="noopener">${escapeHtml(w.t)}</a></div>
          <div class="recap-sub">${escapeHtml(w.dept)} · ${escapeHtml(w.p)} · ${escapeHtml(w.d)}</div>
          <div class="recap-sub">${escapeHtml(gapLine)}</div>
        </div>
        <div class="recap-score">
          <strong>${r.total.toLocaleString("fr-FR")}</strong>
          <span class="muted">/ 5 000</span>
        </div>
      `;
      list.appendChild(item);
    });

    $("topbarProgress").textContent = "";
    showView("end");
    window.scrollTo({ top: 0, behavior: "smooth" });

    const commBox = $("endCommunityBox");
    if (cloud && cloud.isReady()) {
      commBox.classList.remove("hide");
      $("endAuthPrompt").classList.toggle("hide", Boolean(cloud.getUser() && cloud.getProfile()));
      $("endSyncNotice").classList.add("hide");
      const lb = await cloud.getDailyLeaderboard(day.key);
      if (lb) {
        renderDistributionChart($("endDistChart"), $("endDistSummary"), lb.scores, total, Boolean(lb.myRow));
        renderLeaderboardRows($("endLeaderboardList"), lb.top, 8);
      }
    } else {
      commBox.classList.add("hide");
    }
    return true;
  }

  /* -------------------- Community: Chart, Leaderboard & Auth -------------------- */
  function renderDistributionChart(containerEl, summaryEl, scores, myScore, myScoreInList = true) {
    const buckets = new Array(10).fill(0);
    const list = Array.isArray(scores) ? [...scores] : [];
    const hasMyScore = typeof myScore === "number";
    // Include player's own score in bars preview even if not yet submitted (guest)
    const displayScores = hasMyScore && !myScoreInList ? [...list, myScore] : list;

    for (const s of displayScores) {
      const idx = Math.min(9, Math.max(0, Math.floor(s / 5000)));
      buckets[idx]++;
    }
    const maxCount = Math.max(1, ...buckets);
    const myBucket = hasMyScore ? Math.min(9, Math.max(0, Math.floor(myScore / 5000))) : -1;

    if (!displayScores.length) {
      summaryEl.textContent = "Aucun score enregistré aujourd'hui pour le moment.";
      containerEl.innerHTML = '<div class="lb-empty">Soyez le premier à compléter le défi du jour !</div>';
      return;
    }

    const avg = list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : Math.round(myScore);
    const denom = myScoreInList ? list.length - 1 : list.length;
    if (hasMyScore && denom >= 1) {
      const below = list.filter((s) => s < myScore).length;
      const pct = Math.min(100, Math.max(0, Math.round((below / denom) * 100)));
      summaryEl.textContent = `Mieux que ${pct} % des joueurs · Moy. ${avg.toLocaleString("fr-FR")} pts (${list.length} joueur${list.length > 1 ? "s" : ""})`;
    } else if (list.length === 1) {
      summaryEl.textContent = `1 joueur aujourd'hui · Moy. ${avg.toLocaleString("fr-FR")} pts`;
    } else if (list.length > 1) {
      summaryEl.textContent = `${list.length} joueurs aujourd'hui · Moy. ${avg.toLocaleString("fr-FR")} pts`;
    } else {
      summaryEl.textContent = "Connectez-vous pour apparaître dans les statistiques du jour.";
    }

    const W = 400;
    const H = 104;
    const padL = 8;
    const padR = 8;
    const padT = 16;
    const padB = 22;
    const chartH = H - padT - padB;
    const step = (W - padL - padR) / 10;
    const barW = step - 6;

    let bars = "";
    let curvePts = [];
    for (let i = 0; i < 10; i++) {
      const h = buckets[i] > 0 ? Math.max(5, (buckets[i] / maxCount) * chartH) : 2;
      const x = padL + i * step + 3;
      const y = padT + (chartH - h);
      const isMine = i === myBucket;
      const fill = isMine ? "var(--accent)" : "var(--border)";
      const opacity = buckets[i] > 0 ? (isMine ? "1" : "0.85") : "0.35";
      bars += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${fill}" opacity="${opacity}"></rect>`;
      if (isMine) {
        const cx = x + barW / 2;
        bars += `<text x="${cx.toFixed(1)}" y="${Math.max(11, y - 4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--accent)">Vous</text>`;
      }
      curvePts.push(`${(x + barW / 2).toFixed(1)},${y.toFixed(1)}`);
    }

    const axisLabels = [
      [0, "0"], [2, "10k"], [4, "20k"], [6, "30k"], [8, "40k"], [10, "50k"],
    ];
    let labels = "";
    for (const [idx, txt] of axisLabels) {
      const lx = padL + idx * step;
      const anchor = idx === 0 ? "start" : idx === 10 ? "end" : "middle";
      labels += `<text x="${lx.toFixed(1)}" y="${H - 5}" text-anchor="${anchor}" font-size="9.5" fill="var(--muted)">${txt}</text>`;
    }

    containerEl.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Histogramme des scores du jour">
        <line x1="${padL}" y1="${padT + chartH}" x2="${W - padR}" y2="${padT + chartH}" stroke="var(--border)" stroke-width="1"></line>
        ${bars}
        <polyline fill="none" stroke="var(--accent)" stroke-width="1.4" stroke-opacity="0.45" points="${curvePts.join(" ")}"></polyline>
        ${labels}
      </svg>
    `;
  }

  function renderLeaderboardRows(containerEl, rows, limit = 30) {
    if (!rows || !rows.length) {
      containerEl.innerHTML = '<div class="lb-empty">Aucun score enregistré aujourd\'hui. Jouez le défi du jour et connectez-vous pour ouvrir le classement !</div>';
      return;
    }
    const medals = { 1: "🥇", 2: "🥈", 3: "🥉" };
    containerEl.innerHTML = rows
      .slice(0, limit)
      .map((r) => `
        <div class="lb-row${r.isMe ? " is-me" : ""}">
          <span class="lb-rank">${medals[r.rank] || "#" + r.rank}</span>
          <div class="lb-user">
            <span class="lb-name">${escapeHtml(r.username)}${r.isMe ? " (vous)" : ""}</span>
            ${r.streak > 0 ? `<span class="lb-streak">🔥 ${r.streak}</span>` : ""}
          </div>
          <span class="lb-score">${r.total.toLocaleString("fr-FR")} pts</span>
        </div>
      `)
      .join("");
  }

  async function syncEndScreenCommunity(dayKey, total, totalGeo, totalTime, compactRounds) {
    const cloud = window.LouvreumCloud;
    const authPrompt = $("endAuthPrompt");
    const syncNotice = $("endSyncNotice");
    authPrompt.classList.add("hide");
    syncNotice.classList.add("hide");

    const user = cloud.getUser();
    const profile = cloud.getProfile();

    if (user && profile) {
      const res = await cloud.submitDailyScore({
        dayKey,
        totalScore: total,
        geoScore: totalGeo,
        timeScore: totalTime,
        rounds: compactRounds,
      });
      store.set(`louvreum:pendingDaily:${dayKey}`, "");
      cloudTodayRecord = await cloud.getMyDailyScore(dayKey);
      const updatedProf = cloud.getProfile();
      if (res.saved) {
        syncNotice.textContent = `Score officiel enregistré ! Série synchronisée : 🔥 ${updatedProf?.current_streak || 1} jour${(updatedProf?.current_streak || 1) > 1 ? "s" : ""}.`;
        syncNotice.classList.remove("hide");
      } else if (res.reason === "already_submitted") {
        const official = cloudTodayRecord ? cloudTodayRecord.total_score.toLocaleString("fr-FR") : "—";
        syncNotice.textContent = `Rejeu hors classement — votre score officiel du jour reste ${official} / 50 000 pts.`;
        syncNotice.classList.remove("hide");
      }
    } else if (user && !profile) {
      openAuthModal();
    } else if (isDailyReplay) {
      const localToday = store.getJSON(`louvreum:daily:${dayKey}`, null);
      const firstScore = localToday ? localToday.total.toLocaleString("fr-FR") : "—";
      syncNotice.textContent = `Rejeu hors classement — votre premier score du jour reste ${firstScore} / 50 000 pts.`;
      syncNotice.classList.remove("hide");
    } else {
      authPrompt.classList.remove("hide");
    }

    const lb = await cloud.getDailyLeaderboard(dayKey);
    if (lb) {
      const refScore = cloudTodayRecord && cloudTodayRecord.day_key === dayKey ? cloudTodayRecord.total_score : total;
      renderDistributionChart($("endDistChart"), $("endDistSummary"), lb.scores, refScore, Boolean(lb.myRow));
      renderLeaderboardRows($("endLeaderboardList"), lb.top, 8);
    }
  }

  async function openLeaderboardModal() {
    const day = getDayInfo();
    $("lbDateLabel").textContent = `Défi du ${day.label}`;
    $("lbDistSummary").textContent = "Chargement…";
    $("lbDistChart").innerHTML = "";
    $("lbList").innerHTML = '<div class="lb-empty">Chargement du classement…</div>';
    openModalEl($("leaderboardModal"), $("btnCloseLb"));

    const cloud = window.LouvreumCloud;
    if (!cloud || !cloud.isReady()) {
      $("lbList").innerHTML = '<div class="lb-empty">Classement indisponible hors connexion.</div>';
      $("lbDistSummary").textContent = "";
      return;
    }
    const lb = await cloud.getDailyLeaderboard(day.key);
    if (!lb) {
      $("lbList").innerHTML = '<div class="lb-empty">Impossible de charger le classement pour le moment.</div>';
      $("lbDistSummary").textContent = "";
      return;
    }
    const myScore = lb.myRow ? lb.myRow.total : (lastEndTotal ?? null);
    renderDistributionChart($("lbDistChart"), $("lbDistSummary"), lb.scores, myScore, Boolean(lb.myRow));
    renderLeaderboardRows($("lbList"), lb.top, 30);
  }

  function closeLeaderboardModal() {
    closeModalEl($("leaderboardModal"));
  }

  function setModalMsg(elId, text, type) {
    const el = $(elId);
    if (!text) {
      el.classList.add("hide");
      el.textContent = "";
      return;
    }
    el.textContent = text;
    el.className = `auth-msg ${type === "err" ? "err" : "ok"}`;
    el.classList.remove("hide");
  }

  function updateAccountUI() {
    const cloud = window.LouvreumCloud;
    const user = cloud ? cloud.getUser() : null;
    const profile = cloud ? cloud.getProfile() : null;
    const pill = $("btnAccount");
    const lbl = $("accountBtnLabel");

    if (user && profile) {
      pill.classList.add("signed-in");
      const streak = activeProfileStreak(profile);
      lbl.textContent = streak > 0 ? `${profile.username} · 🔥${streak}` : profile.username;
    } else if (user) {
      pill.classList.add("signed-in");
      lbl.textContent = "Choisir pseudo";
    } else {
      pill.classList.remove("signed-in");
      lbl.textContent = "Connexion";
    }
    renderAuthModalState();
  }

  function renderAuthModalState() {
    const cloud = window.LouvreumCloud;
    const user = cloud ? cloud.getUser() : null;
    const profile = cloud ? cloud.getProfile() : null;
    const isRecovery = cloud ? cloud.isRecoveryMode() : false;

    $("authResetPasswordView").classList.toggle("hide", !(user && isRecovery));
    $("authSignedOutView").classList.toggle("hide", Boolean(user));
    $("authSetupProfileView").classList.toggle("hide", !(user && !isRecovery && !profile));
    $("authProfileView").classList.toggle("hide", !(user && !isRecovery && profile));

    if (user && isRecovery) {
      $("authModalTitle").textContent = "Nouveau mot de passe";
    } else if (user && profile) {
      $("authModalTitle").textContent = "Mon profil";
      $("profileAvatar").textContent = (profile.username || "L").charAt(0).toUpperCase();
      $("profileName").textContent = profile.username;
      $("profileEmail").textContent = user.email || "";
      $("profStreak").textContent = activeProfileStreak(profile);
      $("profBestStreak").textContent = profile.best_streak || 0;
      $("profBestScore").textContent = profile.best_score ? profile.best_score.toLocaleString("fr-FR") : "—";
      $("profGames").textContent = profile.games_played || 0;
      $("renameInput").value = profile.username;
    } else if (user && !profile) {
      $("authModalTitle").textContent = "Choisissez votre pseudo";
    } else {
      $("authModalTitle").textContent = "Compte Louvreum";
    }
  }

  function formatDayKeyShort(dayKey) {
    const parts = String(dayKey || "").split("-").map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return dayKey;
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    return dt.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
  }

  function renderProfileMastery(rows) {
    const box = $("profileMasteryBox");
    const listEl = $("profileMasteryList");
    const metaEl = $("profileMasteryMeta");
    if (!box || !listEl) return;

    const statsByDept = new Map();
    let totalWorks = 0;
    for (const row of rows || []) {
      const rounds = Array.isArray(row.rounds) ? row.rounds : [];
      for (const r of rounds) {
        const w = ARTWORK_BY_ID.get(r.id);
        if (!w) continue;
        totalWorks++;
        const entry = statsByDept.get(w.dept) || { count: 0, sum: 0 };
        entry.count++;
        entry.sum += Math.max(0, Math.min(5000, Number(r.s) || 0));
        statsByDept.set(w.dept, entry);
      }
    }

    if (!totalWorks || !statsByDept.size) {
      box.classList.add("hide");
      listEl.innerHTML = "";
      if (metaEl) metaEl.textContent = "";
      return;
    }

    const ranked = [...statsByDept.entries()]
      .map(([dept, st]) => {
        const avgScore = st.sum / st.count;
        const pct = Math.max(0, Math.min(100, Math.round((avgScore / 5000) * 100)));
        return { dept, count: st.count, pct, tier: scoreTier(avgScore, 5000).cls };
      })
      .sort((a, b) => b.pct - a.pct || b.count - a.count);

    if (metaEl) {
      metaEl.textContent = `${totalWorks} œuvre${totalWorks > 1 ? "s" : ""} · cliquer pour réviser`;
    }
    listEl.innerHTML = ranked
      .map((item) => {
        const meta = DEPT_META[item.dept] || { short: item.dept, icon: "🏛️" };
        return `
          <button type="button" class="mastery-row" data-mastery-dept="${escapeHtml(item.dept)}" title="Lancer une partie libre 100 % ${escapeHtml(meta.short)}">
            <span class="mastery-name">
              <span aria-hidden="true">${meta.icon}</span>
              <span class="mastery-name-txt">${escapeHtml(meta.short)}</span>
              <span class="mastery-cnt">(${item.count})</span>
            </span>
            <span class="mastery-pct">${item.pct} %<span class="hist-chevron" aria-hidden="true">›</span></span>
            <div class="mastery-bar-wrap">
              <div class="hist-bar-track"><div class="hist-bar-fill ${item.tier}" style="width:${Math.max(3, item.pct)}%"></div></div>
            </div>
          </button>
        `;
      })
      .join("");

    listEl.querySelectorAll(".mastery-row[data-mastery-dept]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const dept = btn.dataset.masteryDept;
        if (!dept) return;
        closeAuthModal();
        startGame("free", dept);
      });
    });
    box.classList.remove("hide");
  }

  async function loadProfileHistory() {
    const cloud = window.LouvreumCloud;
    const listEl = $("profileHistoryList");
    const metaEl = $("profileHistoryMeta");
    if (!cloud || !cloud.getUser() || !listEl) return;
    const userId = cloud.getUser().id;
    if (metaEl) metaEl.textContent = "";
    listEl.innerHTML = '<div class="lb-empty" style="padding:10px">Chargement de votre historique…</div>';
    const rows = await cloud.getMyHistory(500);
    // Ignore stale response if user signed out or switched mid-request
    if (!cloud.getUser() || cloud.getUser().id !== userId) return;
    profileHistoryCache = new Map(rows.map((r) => [r.day_key, r]));
    renderProfileMastery(rows);
    if (!rows.length) {
      listEl.innerHTML = '<div class="lb-empty" style="padding:10px">Aucun défi du jour enregistré pour le moment.</div>';
      return;
    }
    if (metaEl) {
      const avg = Math.round(rows.reduce((sum, r) => sum + r.total_score, 0) / rows.length);
      metaEl.textContent =
        rows.length > 1
          ? `${rows.length} défis · moy. ${avg.toLocaleString("fr-FR")}`
          : "1 défi";
    }
    const todayKey = getDayInfo().key;
    listEl.innerHTML = rows
      .map((r) => {
        const pct = Math.max(2, Math.min(100, Math.round((r.total_score / 50000) * 100)));
        const tier = scoreTier(r.total_score, 50000).cls;
        const isToday = r.day_key === todayKey;
        return `
          <button type="button" class="hist-row" data-day="${escapeHtml(r.day_key)}" title="Revoir le récapitulatif des 10 œuvres de ce défi">
            <span class="hist-date">${escapeHtml(formatDayKeyShort(r.day_key))}${isToday ? '<span class="hist-today">Aujourd\'hui</span>' : ""}</span>
            <span class="hist-score">${r.total_score.toLocaleString("fr-FR")} <span class="muted" style="font-weight:400">/ 50 000</span><span class="hist-chevron" aria-hidden="true">›</span></span>
            <div class="hist-sub">
              <div class="hist-bar-track"><div class="hist-bar-fill ${tier}" style="width:${pct}%"></div></div>
              <span>🗺️ ${r.geo_score.toLocaleString("fr-FR")} · ⏳ ${r.time_score.toLocaleString("fr-FR")}</span>
            </div>
          </button>
        `;
      })
      .join("");
    listEl.querySelectorAll(".hist-row[data-day]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const dk = btn.dataset.day;
        if (!dk) return;
        btn.disabled = true;
        try {
          const ok = await openDailyReview(dk);
          if (ok) closeAuthModal();
          else setModalMsg("profileMsg", "Impossible de charger le récapitulatif de ce défi.", "err");
        } finally {
          btn.disabled = false;
        }
      });
    });
  }

  function openAuthModal() {
    setModalMsg("authMsg", "");
    setModalMsg("setupMsg", "");
    setModalMsg("profileMsg", "");
    setModalMsg("newPwMsg", "");
    $("deleteConfirmBox").classList.add("hide");
    $("formResetRequest").classList.add("hide");
    if ($("tabPassword").classList.contains("active")) {
      $("formPassword").classList.remove("hide");
    }
    renderAuthModalState();
    const prefFocus =
      !$("authResetPasswordView").classList.contains("hide") ? $("newPwInput") :
      !$("authSetupProfileView").classList.contains("hide") ? $("setupUsername") :
      !$("authSignedOutView").classList.contains("hide") ? $("pwEmail") :
      $("btnCloseAuth");
    openModalEl($("authModal"), prefFocus);
    if (window.LouvreumCloud && window.LouvreumCloud.getUser() && window.LouvreumCloud.getProfile()) {
      loadProfileHistory();
    }
  }

  function closeAuthModal() {
    $("deleteConfirmBox").classList.add("hide");
    closeModalEl($("authModal"));
  }

  function openPrivacyModal() {
    setModalMsg("privacyLocalMsg", "");
    openModalEl($("privacyModal"), $("btnClosePrivacy"));
  }

  function closePrivacyModal() {
    closeModalEl($("privacyModal"));
  }

  function openHelpModal() {
    openModalEl($("helpModal"), $("btnCloseHelp"));
  }

  function closeHelpModal() {
    closeModalEl($("helpModal"));
  }

  function clearAllLocalLouvreumData() {
    try {
      const toRemove = [];
      for (let k = 0; k < localStorage.length; k++) {
        const key = localStorage.key(k);
        if (key && key.startsWith("louvreum:")) toRemove.push(key);
      }
      toRemove.forEach((k) => localStorage.removeItem(k));
    } catch { /* ignore */ }
  }

  async function syncPendingDailyIfAny() {
    if (isSyncingCloud) return;
    const cloud = window.LouvreumCloud;
    if (!cloud || !cloud.getUser() || !cloud.getProfile()) return;
    isSyncingCloud = true;
    try {
      const day = getDayInfo();
      const pending = store.getJSON(`louvreum:pendingDaily:${day.key}`, null);
      if (pending && pending.dayKey === day.key) {
        store.set(`louvreum:pendingDaily:${day.key}`, "");
        await cloud.submitDailyScore(pending);
      }
      cloudTodayRecord = await cloud.getMyDailyScore(day.key);
      updateAccountUI();
      if (!$("viewIntro").classList.contains("hide")) {
        renderIntro();
      } else if (!$("viewEnd").classList.contains("hide") && mode === "daily") {
        const lb = await cloud.getDailyLeaderboard(day.key);
        if (lb) {
          $("endAuthPrompt").classList.add("hide");
          const prof = cloud.getProfile();
          $("endSyncNotice").textContent = `Score synchronisé ! Série : 🔥 ${prof?.current_streak || 1} jour${(prof?.current_streak || 1) > 1 ? "s" : ""}.`;
          $("endSyncNotice").classList.remove("hide");
          const refScore = cloudTodayRecord ? cloudTodayRecord.total_score : lastEndTotal;
          renderDistributionChart($("endDistChart"), $("endDistSummary"), lb.scores, refScore, Boolean(lb.myRow));
          renderLeaderboardRows($("endLeaderboardList"), lb.top, 8);
        }
      }
    } finally {
      isSyncingCloud = false;
    }
  }

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* -------------------- Lightbox & Modals -------------------- */
  function openLightbox() {
    if (!currentImgUrl) return;
    $("lightboxImg").src = currentImgUrl;
    $("lightboxMat").textContent = $("materialsText").textContent;
    openModalEl($("lightboxModal"), $("btnCloseLightbox"));
  }

  function closeLightbox() {
    closeModalEl($("lightboxModal"));
  }

  function openFreeModeModal() {
    $("freeAllCount").textContent = `${ARTWORKS.length.toLocaleString("fr-FR")} œuvres · mélange des 8 départements`;
    const grid = $("deptPickerGrid");
    const counts = new Map();
    for (const w of ARTWORKS) {
      counts.set(w.dept, (counts.get(w.dept) || 0) + 1);
    }
    const ordered = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    grid.innerHTML = ordered
      .map(([dept, cnt]) => {
        const meta = DEPT_META[dept] || { short: dept, icon: "🏛️" };
        return `
          <button class="dept-choice" type="button" data-dept="${escapeHtml(dept)}">
            <span class="dept-icon" aria-hidden="true">${meta.icon}</span>
            <span class="dept-meta">
              <span class="dept-choice-name">${escapeHtml(meta.short)}</span>
              <span class="dept-choice-cnt">${cnt} œuvres vérifiées</span>
            </span>
          </button>
        `;
      })
      .join("");
    grid.querySelectorAll(".dept-choice").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeFreeModeModal();
        startGame("free", btn.dataset.dept);
      });
    });
    openModalEl($("freeModeModal"), $("btnFreeAllDepts"));
  }

  function closeFreeModeModal() {
    closeModalEl($("freeModeModal"));
  }

  /* -------------------- Event Wiring -------------------- */
  function init() {
    applyTheme(getTheme());

    $("btnTheme").addEventListener("click", () => {
      const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      applyTheme(next);
    });

    $("btnHome").addEventListener("click", renderIntro);
    $("btnEndHome").addEventListener("click", renderIntro);

    $("btnPlayDaily").addEventListener("click", () => startGame("daily"));
    $("btnReviewDaily").addEventListener("click", () => openDailyReview());
    $("btnPlayFree").addEventListener("click", openFreeModeModal);
    $("btnPlayVisitor").addEventListener("click", () => startGame("visitor"));
    $("btnPlayCurator").addEventListener("click", () => startGame("curator"));
    $("btnPlayAgainFree").addEventListener("click", () => {
      if (mode === "free") startGame("free", freeDept);
      else if (mode === "daily") openFreeModeModal();
      else startGame(mode);
    });

    // Free mode / department picker modal
    $("btnFreeAllDepts").addEventListener("click", () => {
      closeFreeModeModal();
      startGame("free", null);
    });
    $("btnCloseFreeMode").addEventListener("click", closeFreeModeModal);
    $("freeModeModal").addEventListener("click", (e) => {
      if (e.target === $("freeModeModal")) closeFreeModeModal();
    });

    $("tabWorldMap").addEventListener("click", () => setActiveMapTab("world"));
    $("tabLouvreMap").addEventListener("click", () => setActiveMapTab("louvre"));

    $("btnValidate").addEventListener("click", validateGuess);
    $("btnNext").addEventListener("click", nextRound);

    $("btnResetMap").addEventListener("click", () => {
      if (map) map.setView(DEFAULT_VIEW.center, DEFAULT_VIEW.zoom, { animate: true });
    });

    $("btnMapStyle").addEventListener("click", () => {
      mapStyle = mapStyle === "physical" ? "minimal" : "physical";
      store.set("louvreum:mapStyle", mapStyle);
      applyMapTiles();
    });

    const slider = $("eraSlider");
    slider.addEventListener("input", updateEraLabel);
    $("btnEraMinus").addEventListener("click", () => {
      slider.value = Math.max(0, Number(slider.value) - 1);
      updateEraLabel();
    });
    $("btnEraPlus").addEventListener("click", () => {
      slider.value = Math.min(SLIDER_MAX, Number(slider.value) + 1);
      updateEraLabel();
    });

    // Lightbox
    $("imgStage").addEventListener("click", openLightbox);
    $("btnZoom").addEventListener("click", (e) => {
      e.stopPropagation();
      openLightbox();
    });
    $("btnCloseLightbox").addEventListener("click", closeLightbox);
    $("lightboxModal").addEventListener("click", (e) => {
      if (e.target === $("lightboxModal")) closeLightbox();
    });

    // Help modal
    $("btnHelp").addEventListener("click", openHelpModal);
    $("btnCloseHelp").addEventListener("click", closeHelpModal);
    $("helpModal").addEventListener("click", (e) => {
      if (e.target === $("helpModal")) closeHelpModal();
    });

    // Leaderboard modal
    $("btnLeaderboard").addEventListener("click", openLeaderboardModal);
    $("btnIntroLeaderboard").addEventListener("click", openLeaderboardModal);
    $("btnEndFullLb").addEventListener("click", openLeaderboardModal);
    $("btnCloseLb").addEventListener("click", closeLeaderboardModal);
    $("leaderboardModal").addEventListener("click", (e) => {
      if (e.target === $("leaderboardModal")) closeLeaderboardModal();
    });

    // Account modal & forms
    $("btnAccount").addEventListener("click", openAuthModal);
    $("btnEndSignIn").addEventListener("click", openAuthModal);
    $("btnCloseAuth").addEventListener("click", closeAuthModal);
    $("authModal").addEventListener("click", (e) => {
      if (e.target === $("authModal")) closeAuthModal();
    });

    const switchAuthTab = (tab) => {
      const isMagic = tab === "magic";
      $("tabMagic").classList.toggle("active", isMagic);
      $("tabMagic").setAttribute("aria-selected", String(isMagic));
      $("tabPassword").classList.toggle("active", !isMagic);
      $("tabPassword").setAttribute("aria-selected", String(!isMagic));
      $("formMagic").classList.toggle("hide", !isMagic);
      $("formPassword").classList.toggle("hide", isMagic);
      $("formResetRequest").classList.add("hide");
      setModalMsg("authMsg", "");
    };
    $("tabMagic").addEventListener("click", () => switchAuthTab("magic"));
    $("tabPassword").addEventListener("click", () => switchAuthTab("password"));

    const setPwMode = (isSignup) => {
      pwSignupMode = isSignup;
      $("btnPwLoginMode").classList.toggle("active", !isSignup);
      $("btnPwSignupMode").classList.toggle("active", isSignup);
      $("pwUsernameWrap").classList.toggle("hide", !isSignup);
      $("forgotPwWrap").classList.toggle("hide", isSignup);
      $("pwUsername").required = isSignup;
      $("pwPass").autocomplete = isSignup ? "new-password" : "current-password";
      $("btnSubmitPw").textContent = isSignup ? "Créer mon compte" : "Se connecter";
      setModalMsg("authMsg", "");
    };
    $("btnPwLoginMode").addEventListener("click", () => setPwMode(false));
    $("btnPwSignupMode").addEventListener("click", () => setPwMode(true));

    // Forgot password request
    $("btnForgotPw").addEventListener("click", () => {
      $("formPassword").classList.add("hide");
      $("formResetRequest").classList.remove("hide");
      if ($("pwEmail").value && !$("resetEmail").value) {
        $("resetEmail").value = $("pwEmail").value;
      }
      setModalMsg("authMsg", "");
    });
    $("btnBackToLogin").addEventListener("click", () => {
      $("formResetRequest").classList.add("hide");
      $("formPassword").classList.remove("hide");
      setModalMsg("authMsg", "");
    });
    $("formResetRequest").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = $("btnSendReset");
      btn.disabled = true;
      setModalMsg("authMsg", "");
      try {
        await window.LouvreumCloud.sendPasswordReset($("resetEmail").value);
        setModalMsg(
          "authMsg",
          "Lien envoyé ! Si un compte correspond à cet email, cliquez sur le lien reçu pour choisir un nouveau mot de passe.",
          "ok"
        );
      } catch (err) {
        setModalMsg("authMsg", err.message, "err");
      } finally {
        btn.disabled = false;
      }
    });

    // Save new password after clicking recovery email link
    $("formNewPassword").addEventListener("submit", async (e) => {
      e.preventDefault();
      const p1 = $("newPwInput").value;
      const p2 = $("newPwConfirm").value;
      if (p1 !== p2) {
        setModalMsg("newPwMsg", "Les deux mots de passe ne correspondent pas.", "err");
        return;
      }
      const btn = $("btnSaveNewPw");
      btn.disabled = true;
      setModalMsg("newPwMsg", "");
      try {
        await window.LouvreumCloud.updatePassword(p1);
        $("newPwInput").value = "";
        $("newPwConfirm").value = "";
        setModalMsg("profileMsg", "Mot de passe mis à jour avec succès !", "ok");
        renderAuthModalState();
        if (window.LouvreumCloud.getProfile()) loadProfileHistory();
      } catch (err) {
        setModalMsg("newPwMsg", err.message, "err");
      } finally {
        btn.disabled = false;
      }
    });

    $("formMagic").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = $("btnSendMagic");
      btn.disabled = true;
      setModalMsg("authMsg", "");
      try {
        await window.LouvreumCloud.sendMagicLink($("magicEmail").value);
        setModalMsg("authMsg", "Lien envoyé ! Ouvrez votre boîte mail et cliquez sur le lien pour vous connecter.", "ok");
      } catch (err) {
        setModalMsg("authMsg", err.message, "err");
      } finally {
        btn.disabled = false;
      }
    });

    $("formPassword").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = $("btnSubmitPw");
      btn.disabled = true;
      setModalMsg("authMsg", "");
      try {
        if (pwSignupMode) {
          const res = await window.LouvreumCloud.signUpPassword(
            $("pwEmail").value,
            $("pwPass").value,
            $("pwUsername").value
          );
          if (res.needsConfirmation) {
            setModalMsg("authMsg", "Compte créé ! Vérifiez votre boîte mail pour confirmer votre adresse.", "ok");
          } else if (res.usernameError || !window.LouvreumCloud.getProfile()) {
            const u = window.LouvreumCloud.getUser();
            if (u) triedAutoUsernameFor = u.id;
            renderAuthModalState();
            setModalMsg("setupMsg", res.usernameError || "Choisissez un autre pseudo pour finaliser votre compte.", "err");
          } else {
            await syncPendingDailyIfAny();
            closeAuthModal();
          }
        } else {
          await window.LouvreumCloud.signInPassword($("pwEmail").value, $("pwPass").value);
          await syncPendingDailyIfAny();
          if (window.LouvreumCloud.getProfile()) closeAuthModal();
        }
      } catch (err) {
        setModalMsg("authMsg", err.message, "err");
      } finally {
        btn.disabled = false;
      }
    });

    $("formSetupProfile").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = $("btnSaveSetup");
      btn.disabled = true;
      setModalMsg("setupMsg", "");
      try {
        await window.LouvreumCloud.saveUsername($("setupUsername").value);
        await syncPendingDailyIfAny();
        closeAuthModal();
      } catch (err) {
        setModalMsg("setupMsg", err.message, "err");
      } finally {
        btn.disabled = false;
      }
    });

    $("formRename").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = $("btnRename");
      btn.disabled = true;
      setModalMsg("profileMsg", "");
      try {
        await window.LouvreumCloud.saveUsername($("renameInput").value);
        setModalMsg("profileMsg", "Pseudo mis à jour !", "ok");
        updateAccountUI();
      } catch (err) {
        setModalMsg("profileMsg", err.message, "err");
      } finally {
        btn.disabled = false;
      }
    });

    $("btnSignOut").addEventListener("click", async () => {
      await window.LouvreumCloud.signOut();
      cloudTodayRecord = null;
      profileHistoryCache.clear();
      closeAuthModal();
      if (!$("viewIntro").classList.contains("hide")) renderIntro();
    });

    // RGPD: Export data (JSON) & Permanent account deletion
    $("btnExportData").addEventListener("click", async () => {
      const btn = $("btnExportData");
      btn.disabled = true;
      setModalMsg("profileMsg", "");
      try {
        const payload = await window.LouvreumCloud.exportMyData();
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `louvreum-mes-donnees-${getDayInfo().key}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        setModalMsg("profileMsg", "Vos données personnelles ont été téléchargées (JSON).", "ok");
      } catch (err) {
        setModalMsg("profileMsg", err.message, "err");
      } finally {
        btn.disabled = false;
      }
    });

    $("btnDeleteAccount").addEventListener("click", () => {
      $("deleteConfirmBox").classList.remove("hide");
    });
    $("btnCancelDelete").addEventListener("click", () => {
      $("deleteConfirmBox").classList.add("hide");
    });
    $("btnConfirmDelete").addEventListener("click", async () => {
      const btn = $("btnConfirmDelete");
      btn.disabled = true;
      setModalMsg("profileMsg", "");
      try {
        await window.LouvreumCloud.deleteMyAccount();
        clearAllLocalLouvreumData();
        cloudTodayRecord = null;
        profileHistoryCache.clear();
        closeAuthModal();
        renderIntro();
      } catch (err) {
        setModalMsg("profileMsg", err.message, "err");
      } finally {
        btn.disabled = false;
      }
    });

    // Privacy / RGPD modal
    $("btnOpenPrivacyIntro").addEventListener("click", openPrivacyModal);
    $("btnOpenPrivacyAuth").addEventListener("click", () => {
      closeAuthModal();
      openPrivacyModal();
    });
    $("btnClosePrivacy").addEventListener("click", closePrivacyModal);
    $("privacyModal").addEventListener("click", (e) => {
      if (e.target === $("privacyModal")) closePrivacyModal();
    });
    $("btnClearLocalData").addEventListener("click", () => {
      clearAllLocalLouvreumData();
      setModalMsg("privacyLocalMsg", "Toutes vos données locales sur cet appareil ont été effacées.", "ok");
      if (!$("viewIntro").classList.contains("hide")) renderIntro();
    });

    // Handle phone rotation / viewport resize cleanly for Leaflet
    let resizeTimer = null;
    const onResize = () => {
      if (!map) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => map.invalidateSize(), 120);
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);

    // Keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeLightbox();
        closeHelpModal();
        closeAuthModal();
        closeLeaderboardModal();
        closeFreeModeModal();
        closePrivacyModal();
        return;
      }
      if ($("viewGame").classList.contains("hide")) return;
      const modalOpen =
        !$("lightboxModal").classList.contains("hide") ||
        !$("helpModal").classList.contains("hide") ||
        !$("authModal").classList.contains("hide") ||
        !$("leaderboardModal").classList.contains("hide") ||
        !$("freeModeModal").classList.contains("hide") ||
        !$("privacyModal").classList.contains("hide");
      if (modalOpen) return;

      if (e.key === "Enter") {
        const readyToSubmit =
          canGuess &&
          (!usesWorld(mode) || Boolean(currentGuess)) &&
          (!usesLouvre(mode) || Boolean(currentLouvreGuess));
        if (readyToSubmit) {
          e.preventDefault();
          validateGuess();
        } else if (!canGuess && !$("btnNext").classList.contains("hide")) {
          e.preventDefault();
          nextRound();
        }
      } else if (canGuess && usesTime(mode) && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        if (document.activeElement !== slider) {
          e.preventDefault();
          const delta = e.key === "ArrowLeft" ? -1 : 1;
          slider.value = Math.max(0, Math.min(SLIDER_MAX, Number(slider.value) + delta));
          updateEraLabel();
        }
      }
    });

    renderIntro();

    // Initialize Supabase Cloud sync
    if (window.LouvreumCloud) {
      window.LouvreumCloud.onChange(async ({ user, profile, recoveryMode }) => {
        updateAccountUI();
        if (user && recoveryMode) {
          openAuthModal();
          return;
        }
        if (user && !profile) {
          // If user signed up with pending_username metadata, auto-create their profile seamlessly (once per user)
          const pendingName = user.user_metadata?.pending_username;
          if (pendingName && triedAutoUsernameFor !== user.id) {
            triedAutoUsernameFor = user.id;
            try {
              await window.LouvreumCloud.saveUsername(pendingName);
              await syncPendingDailyIfAny();
              return;
            } catch (err) {
              // Fallback to asking user to pick an available username
              openAuthModal();
              setModalMsg("setupMsg", err?.message || "Ce pseudo est déjà pris, choisissez-en un autre.", "err");
              return;
            }
          }
          if ($("authModal").classList.contains("hide")) openAuthModal();
        } else if (user && profile) {
          await syncPendingDailyIfAny();
        } else {
          cloudTodayRecord = null;
          if (!$("viewIntro").classList.contains("hide")) renderIntro();
        }
      });
      window.LouvreumCloud.init();
    }
  }

  init();
})();
