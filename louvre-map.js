/* ==========================================================================
   Louvreum — Plan architectural interactif du Palais du Louvre (Mockup A)
   Secteurs cliquables distincts par étage (-1, 0, 1, 2), zones fermées
   hachurées et bouton discret « Repères » (désactivé par défaut).
   ========================================================================== */

(() => {
  "use strict";

  const FLOOR_DATA = {
    "-1": {
      shortDesc: "Hall sous Pyramide · Douves médiévales (Sully) · Cour Visconti & galeries basses (Denon)",
      closed: [
        { d: "M 64 26 H 222 V 114 H 64 Z", msg: "Richelieu Ouest n'est pas exposé au niveau -1" },
        { d: "M 426 26 H 604 V 142 H 558 V 74 H 426 Z", msg: "Sully Nord-Est est fermé au public au niveau -1" },
        { d: "M 558 142 H 604 V 270 H 532 V 222 H 558 Z", msg: "Sully Est/Sud-Est n'est pas exposé au niveau -1" },
        { d: "M 32 222 H 184 V 268 H 32 Z", msg: "La Grande Galerie Ouest n'existe pas au niveau -1" },
      ],
      zones: [
        { id: "r-b-c", wing: "Richelieu", name: "Richelieu · Cour Marly bas", rooms: "100–103", d: "M 222 28 H 324 V 112 H 222 Z", cx: 273, cy: 70 },
        { id: "r-b-e", wing: "Richelieu", name: "Richelieu · Cour Puget bas", rooms: "104–105", d: "M 326 28 H 424 V 112 H 326 Z", cx: 375, cy: 70 },
        { id: "s-med", wing: "Sully", name: "Sully · Douves médiévales", rooms: "130–145", d: "M 426 74 H 472 V 222 H 426 Z", cx: 449, cy: 148 },
        { id: "s-spx", wing: "Sully", name: "Sully · Crypte Sud", rooms: "146–159 / 338", d: "M 426 224 H 530 V 268 H 426 Z", cx: 478, cy: 246 },
        { id: "d-b-w", wing: "Denon", name: "Denon · Galeries basses Ouest", rooms: "160–169", d: "M 186 196 H 254 V 268 H 186 Z", cx: 220, cy: 232 },
        { id: "d-visconti", wing: "Denon", name: "Denon · Cour Visconti", rooms: "185–186", d: "M 256 196 H 346 V 268 H 256 Z", cx: 301, cy: 232 },
        { id: "d-b-e", wing: "Denon", name: "Denon · Galeries basses Est", rooms: "170–184", d: "M 348 196 H 424 V 268 H 348 Z", cx: 386, cy: 232 },
      ],
    },
    "0": {
      shortDesc: "Cours vitrées Marly, Puget & Khorsabad · Tour complet Cour Carrée · Galeries Michel-Ange & Daru",
      closed: [
        { d: "M 32 222 H 164 V 268 H 32 Z", msg: "La Grande Galerie Ouest n'est ouverte qu'au niveau 1" },
        { d: "M 256 206 H 344 V 248 H 256 Z", msg: "La Cour Visconti s'expose au niveau -1 (verrière au RdC)" },
      ],
      zones: [
        { id: "r-puget", wing: "Richelieu", name: "Richelieu · Cour Puget", rooms: "200–208", d: "M 66 28 H 184 V 112 H 66 Z", cx: 125, cy: 70 },
        { id: "r-marly", wing: "Richelieu", name: "Richelieu · Cour Marly", rooms: "209–226", d: "M 186 28 H 308 V 112 H 186 Z", cx: 247, cy: 70 },
        { id: "r-khor", wing: "Richelieu", name: "Richelieu · Cour Khorsabad", rooms: "227–236", d: "M 310 28 H 424 V 112 H 310 Z", cx: 367, cy: 70 },
        { id: "s-n", wing: "Sully", name: "Sully · Cour Carrée Nord", rooms: "300–310", d: "M 426 28 H 602 V 74 H 426 Z", cx: 514, cy: 51 },
        { id: "s-e", wing: "Sully", name: "Sully · Cour Carrée Est", rooms: "311–322", d: "M 556 76 H 602 V 220 H 556 Z", cx: 579, cy: 148 },
        { id: "s-s", wing: "Sully", name: "Sully · Cour Carrée Sud", rooms: "323–337", d: "M 426 222 H 602 V 268 H 426 Z", cx: 514, cy: 245 },
        { id: "s-w", wing: "Sully", name: "Sully · Cour Carrée Ouest", rooms: "339–348", d: "M 426 76 H 472 V 220 H 426 Z", cx: 449, cy: 148 },
        { id: "d-ma", wing: "Denon", name: "Denon · Galerie Michel-Ange", rooms: "400–403", d: "M 166 222 H 186 V 196 H 254 V 268 H 166 Z", cx: 214, cy: 238 },
        { id: "d-c", wing: "Denon", name: "Denon · Salle du Manège", rooms: "404–405", d: "M 256 250 H 344 V 268 H 256 Z", cx: 300, cy: 259 },
        { id: "d-daru", wing: "Denon", name: "Denon · Galerie Daru & Olympie", rooms: "406–430", d: "M 346 196 H 424 V 268 H 346 Z", cx: 385, cy: 232 },
      ],
    },
    "1": {
      shortDesc: "Grande Galerie complète · Salle des États · Galerie d'Apollon · Galeries autour des cours Richelieu",
      closed: [
        { d: "M 108 56 H 152 V 84 H 108 Z", msg: "Puits de lumière de la Cour Puget (exposé au niveau 0)" },
        { d: "M 224 56 H 270 V 84 H 224 Z", msg: "Puits de lumière de la Cour Marly (exposé au niveau 0)" },
        { d: "M 340 56 H 384 V 84 H 340 Z", msg: "Puits de lumière de la Cour Khorsabad (exposé au niveau 0)" },
        { d: "M 256 204 H 338 V 236 H 256 Z", msg: "Cour Visconti en contrebas (accessible au niveau -1)" },
      ],
      zones: [
        { id: "r1-w", wing: "Richelieu", name: "Richelieu · Ouest", rooms: "540–564", d: "M 66 28 H 184 V 112 H 66 Z M 108 56 V 84 H 152 V 56 Z", cx: 125, cy: 42 },
        { id: "r1-c", wing: "Richelieu", name: "Richelieu · Centre", rooms: "518–539", d: "M 186 28 H 308 V 112 H 186 Z M 224 56 V 84 H 270 V 56 Z", cx: 247, cy: 42 },
        { id: "r1-e", wing: "Richelieu", name: "Richelieu · Est", rooms: "500–517", d: "M 310 28 H 424 V 112 H 310 Z M 340 56 V 84 H 384 V 56 Z", cx: 367, cy: 42 },
        { id: "s1-n", wing: "Sully", name: "Sully · Nord", rooms: "600–615", d: "M 426 28 H 602 V 74 H 426 Z", cx: 514, cy: 51 },
        { id: "s1-e", wing: "Sully", name: "Sully · Est", rooms: "616–632", d: "M 556 76 H 602 V 220 H 556 Z", cx: 579, cy: 148 },
        { id: "s1-s", wing: "Sully", name: "Sully · Sud", rooms: "633–648", d: "M 426 222 H 602 V 268 H 426 Z", cx: 514, cy: 245 },
        { id: "s1-w", wing: "Sully", name: "Sully · Ouest", rooms: "649–663", d: "M 426 76 H 472 V 220 H 426 Z", cx: 449, cy: 148 },
        { id: "d-gg-w", wing: "Denon", name: "Denon · Grande Galerie Ouest", rooms: "713–735", d: "M 32 224 H 192 V 268 H 32 Z", cx: 112, cy: 246 },
        { id: "d-etats", wing: "Denon", name: "Denon · Salle des États & Salon Carré", rooms: "707–712", d: "M 194 196 H 254 V 238 H 338 V 268 H 194 Z", cx: 256, cy: 252 },
        { id: "d-mollien", wing: "Denon", name: "Denon · Salles Mollien & Daru", rooms: "700–702", d: "M 340 196 H 386 V 268 H 340 Z", cx: 363, cy: 232 },
        { id: "d-apollon", wing: "Denon", name: "Denon · Galerie d'Apollon", rooms: "703–706", d: "M 388 196 H 424 V 268 H 388 Z", cx: 406, cy: 232 },
      ],
    },
    "2": {
      shortDesc: "Sous verrières Richelieu & Sully uniquement · L'Aile Denon n'a pas de niveau 2",
      closed: [
        { d: "M 108 56 H 152 V 84 H 108 Z", msg: "Cour Puget (verrière non cliquable)" },
        { d: "M 224 56 H 270 V 84 H 224 Z", msg: "Cour Marly (verrière non cliquable)" },
        { d: "M 340 56 H 384 V 84 H 340 Z", msg: "Cour Khorsabad (verrière non cliquable)" },
        { d: "M 184 196 H 424 V 268 H 32 V 224 H 184 Z", msg: "L'Aile Denon n'a pas de niveau 2 — choisissez Richelieu ou Sully" },
      ],
      zones: [
        { id: "r2-w", wing: "Richelieu", name: "Richelieu · Ouest (Niv. 2)", rooms: "845–864", d: "M 66 28 H 184 V 112 H 66 Z M 108 56 V 84 H 152 V 56 Z", cx: 125, cy: 42 },
        { id: "r2-c", wing: "Richelieu", name: "Richelieu · Centre (Niv. 2)", rooms: "825–844", d: "M 186 28 H 308 V 112 H 186 Z M 224 56 V 84 H 270 V 56 Z", cx: 247, cy: 42 },
        { id: "r2-e", wing: "Richelieu", name: "Richelieu · Est (Niv. 2)", rooms: "800–824", d: "M 310 28 H 424 V 112 H 310 Z M 340 56 V 84 H 384 V 56 Z", cx: 367, cy: 42 },
        { id: "s2-n", wing: "Sully", name: "Sully · Nord (Niv. 2)", rooms: "900–912", d: "M 426 28 H 602 V 74 H 426 Z", cx: 514, cy: 51 },
        { id: "s2-e", wing: "Sully", name: "Sully · Est (Niv. 2)", rooms: "913–924", d: "M 556 76 H 602 V 220 H 556 Z", cx: 579, cy: 148 },
        { id: "s2-s", wing: "Sully", name: "Sully · Sud (Niv. 2)", rooms: "925–935", d: "M 426 222 H 602 V 268 H 426 Z", cx: 514, cy: 245 },
        { id: "s2-w", wing: "Sully", name: "Sully · Ouest (Niv. 2)", rooms: "936–945", d: "M 426 76 H 472 V 220 H 426 Z", cx: 449, cy: 148 },
      ],
    },
  };

  function getZone(floor, zoneId) {
    const f = FLOOR_DATA[String(floor)];
    if (!f) return null;
    return f.zones.find((z) => z.id === zoneId) || null;
  }

  function mapRoomToZoneId(wing, floor, num) {
    if (wing === "Richelieu") {
      if (floor === -1) return num <= 103 ? "r-b-c" : "r-b-e";
      if (floor === 0) {
        if (num <= 208) return "r-puget";
        if (num <= 226) return "r-marly";
        return "r-khor";
      }
      if (floor === 1) {
        if (num <= 517) return "r1-e";
        if (num <= 539) return "r1-c";
        return "r1-w";
      }
      // Level 2
      if (num <= 824) return "r2-e";
      if (num <= 844) return "r2-c";
      return "r2-w";
    }

    if (wing === "Sully") {
      if (floor === -1) {
        if (num >= 146 || num >= 300) return "s-spx";
        return "s-med";
      }
      if (floor === 0) {
        if (num <= 310) return "s-n";
        if (num <= 322) return "s-e";
        if (num <= 337) return "s-s";
        return "s-w";
      }
      if (floor === 1) {
        if (num <= 615) return "s1-n";
        if (num <= 632) return "s1-e";
        if (num <= 648) return "s1-s";
        return "s1-w";
      }
      // Level 2
      if (num <= 912) return "s2-n";
      if (num <= 924) return "s2-e";
      if (num <= 935) return "s2-s";
      return "s2-w";
    }

    // Denon
    if (floor === -1) {
      if (num >= 185) return "d-visconti";
      if (num >= 170) return "d-b-e";
      return "d-b-w";
    }
    if (floor === 0) {
      if (num <= 403) return "d-ma";
      if (num <= 405) return "d-c";
      return "d-daru";
    }
    // Level 1 Denon
    if (num <= 702) return "d-mollien";
    if (num <= 706) return "d-apollon";
    if (num <= 712) return "d-etats";
    return "d-gg-w";
  }

  /* -------------------- Room String Parser -------------------- */
  function parseLouvreRoom(rmStr) {
    if (!rmStr) return null;
    const mWing = rmStr.match(/Aile\s+(Denon|Sully|Richelieu)/i);
    const mLvl = rmStr.match(/Niveau\s+(-?\d+)/i);
    const mRoom = rmStr.match(/Salle\s+(\d+)/i);
    if (!mWing || !mLvl || !mRoom) return null;

    const wing = mWing[1].charAt(0).toUpperCase() + mWing[1].slice(1).toLowerCase();
    const rawFloor = parseInt(mLvl[1], 10);
    const floor = rawFloor <= -1 ? -1 : Math.min(2, rawFloor);
    const safeFloor = wing === "Denon" && floor > 1 ? 1 : floor;
    const roomNum = parseInt(mRoom[1], 10);

    const zoneId = mapRoomToZoneId(wing, safeFloor, roomNum);
    const zone = getZone(safeFloor, zoneId);
    if (!zone) return null;

    return {
      wing,
      floor: safeFloor,
      rawFloor,
      roomNum,
      zoneId: zone.id,
      zoneName: zone.name,
      x: zone.cx,
      y: zone.cy,
      label: `Salle ${roomNum} · ${wing}, Niv. ${rawFloor}`,
    };
  }

  function floorLabel(f) {
    if (f === -1) return "Niveau -1 / -2";
    if (f === 0) return "Niveau 0 (RdC)";
    return `Niveau ${f}`;
  }

  function calcLouvreScore(guess, target, maxPts) {
    const floorDiff = Math.abs(guess.floor - target.floor);
    const sameWing = guess.wing === target.wing;
    const exactZone = sameWing && floorDiff === 0 && guess.zoneId === target.zoneId;
    const distM = exactZone ? 0 : Math.round(Math.hypot(guess.x - target.x, guess.y - target.y));

    let pts;
    if (exactZone) {
      pts = maxPts;
    } else {
      const wingPenalty = sameWing ? 0 : 45;
      const effectiveDist = distM + floorDiff * 115 + wingPenalty;
      pts = Math.round(maxPts * Math.exp(-Math.max(0, effectiveDist - 20) / 185));
    }
    return {
      pts: Math.max(0, Math.min(maxPts, pts)),
      distM,
      floorDiff,
      sameWing,
      exactZone,
    };
  }

  let widgetSeq = 0;

  /* -------------------- Interactive SVG Sector Widget (Mockup A) -------------------- */
  function createLouvreMap(containerEl, onGuessCallback, options = {}) {
    const isExplore = Boolean(options.explore);
    const hatchId = `lpHatchClosed_${++widgetSeq}`;
    let activeFloor = 0;
    let enabled = true;
    let guess = null;   // { wing, floor, zoneId, zoneName, rooms, x, y }
    let target = null;  // parsed room object
    let zoneCounts = options.zoneCounts || null; // optional { zoneId: number } for explore mode
    let showReperes = isExplore
      ? (options.defaultReperes !== undefined ? Boolean(options.defaultReperes) : true)
      : (() => {
          try { return localStorage.getItem("louvreum:reperes") === "1"; } catch { return false; }
        })();
    let toastTimer = null;

    const root = document.createElement("div");
    root.className = "louvre-plan-widget";

    // Top bar: Floor selector + discreet Repères toggle
    const topRow = document.createElement("div");
    topRow.className = "louvre-top-row";

    const floorBar = document.createElement("div");
    floorBar.className = "floor-bar";
    floorBar.setAttribute("role", "tablist");
    floorBar.setAttribute("aria-label", "Choix du niveau du Louvre");

    const floors = [
      { id: -1, label: "Niv. -1" },
      { id: 0, label: "Niv. 0" },
      { id: 1, label: "Niv. 1" },
      { id: 2, label: "Niv. 2" },
    ];
    const floorBtns = new Map();
    floors.forEach((fl) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "floor-btn";
      b.textContent = fl.label;
      b.dataset.floor = String(fl.id);
      b.addEventListener("click", () => setFloor(fl.id));
      floorBtns.set(fl.id, b);
      floorBar.appendChild(b);
    });

    const repBtn = document.createElement("button");
    repBtn.type = "button";
    repBtn.className = "reperes-btn";
    repBtn.title = "Afficher ou masquer les noms d'ailes et numéros de salles";
    repBtn.innerHTML = '<span class="reperes-dot" aria-hidden="true"></span>Repères';
    repBtn.addEventListener("click", () => {
      showReperes = !showReperes;
      if (!isExplore) {
        try { localStorage.setItem("louvreum:reperes", showReperes ? "1" : "0"); } catch { /* ignore */ }
      }
      updateReperesBtn();
      renderSvg();
    });

    topRow.appendChild(floorBar);
    topRow.appendChild(repBtn);

    // Context line (updates per floor!)
    const contextBar = document.createElement("div");
    contextBar.className = "floor-context-bar";

    // SVG host
    const svgWrap = document.createElement("div");
    svgWrap.className = "louvre-svg-wrap";

    // Legend + closed toast
    const footerRow = document.createElement("div");
    footerRow.className = "louvre-legend-row";
    footerRow.innerHTML = `
      <div class="louvre-legend-items">
        <span class="lp-leg-item"><i class="lp-swatch-open"></i>Secteurs ouverts</span>
        <span class="lp-leg-item"><i class="lp-swatch-closed"></i>Fermé / hors exposition</span>
      </div>
      <span class="lp-closed-toast hide"></span>
    `;
    const toastEl = footerRow.querySelector(".lp-closed-toast");

    root.appendChild(topRow);
    root.appendChild(contextBar);
    root.appendChild(svgWrap);
    root.appendChild(footerRow);

    containerEl.innerHTML = "";
    containerEl.appendChild(root);

    function updateReperesBtn() {
      repBtn.classList.toggle("active", showReperes);
      repBtn.setAttribute("aria-pressed", String(showReperes));
    }

    function showToast(msg) {
      toastEl.textContent = "⚠ " + msg;
      toastEl.classList.remove("hide");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastEl.classList.add("hide"), 3200);
    }

    function hideToast() {
      clearTimeout(toastTimer);
      toastEl.classList.add("hide");
    }

    function updateFloorTabs() {
      floorBtns.forEach((btn, id) => {
        btn.classList.toggle("active", id === activeFloor);
        btn.setAttribute("aria-selected", String(id === activeFloor));
        btn.classList.toggle("has-guess", Boolean(guess && guess.floor === id));
        btn.classList.toggle("has-target", Boolean(target && target.floor === id));
        if (isExplore && zoneCounts) {
          const flZones = FLOOR_DATA[String(id)]?.zones || [];
          const flSum = flZones.reduce((sum, z) => sum + (zoneCounts[z.id] || 0), 0);
          btn.textContent = flSum > 0 ? `Niv. ${id} (${flSum})` : `Niv. ${id}`;
          btn.classList.toggle("is-empty-floor", flSum === 0);
        }
      });
      const fd = FLOOR_DATA[String(activeFloor)];
      contextBar.textContent = `${floorLabel(activeFloor)} · ${fd.shortDesc}`;
    }

    function renderSvg() {
      const fd = FLOOR_DATA[String(activeFloor)];

      const closedMarkup = fd.closed.map((c) => `
        <path d="${c.d}" class="lp-closed-shape" style="fill:url(#${hatchId})" data-closed-msg="${c.msg.replace(/"/g, "&quot;")}"></path>
      `).join("");

      const openMarkup = fd.zones.map((z) => {
        const isSel = Boolean(guess && guess.floor === activeFloor && guess.zoneId === z.id);
        const isTarget = Boolean(target && target.floor === activeFloor && target.zoneId === z.id);
        const cnt = isExplore && zoneCounts ? (zoneCounts[z.id] || 0) : null;
        const isDimmed = cnt !== null && cnt === 0;
        const cls = [
          "lp-sector",
          isSel ? "is-selected" : "",
          isTarget ? "is-target" : "",
          isDimmed ? "is-dimmed" : "",
          !enabled ? "is-locked" : "",
        ].filter(Boolean).join(" ");
        const cntSuffix = cnt !== null ? ` — ${cnt} œuvre${cnt > 1 ? "s" : ""}` : "";
        const ariaLbl = `${z.name} (salles ${z.rooms})${cntSuffix}`.replace(/"/g, "&quot;");
        const kbdAttrs = enabled
          ? ` tabindex="0" role="button" aria-label="${ariaLbl}" aria-pressed="${isSel}"`
          : ` aria-label="${ariaLbl}"`;
        return `<path d="${z.d}" fill-rule="evenodd" class="${cls}" data-zone="${z.id}"${kbdAttrs}></path>`;
      }).join("");

      // Optional Repères overlay (OFF by default in quiz, ON by default in explore)
      const reperesMarkup = showReperes ? `
        <g class="lp-reperes-layer">
          <text x="245" y="18" text-anchor="middle" class="lp-wing-lbl">AILE RICHELIEU</text>
          <text x="514" y="18" text-anchor="middle" class="lp-wing-lbl">AILE SULLY</text>
          <text x="290" y="286" text-anchor="middle" class="lp-wing-lbl">AILE DENON</text>
          ${!isExplore ? fd.zones.map((z) => `
            <text x="${z.cx}" y="${z.cy + 4}" text-anchor="middle" class="lp-room-num">${z.rooms}</text>
          `).join("") : ""}
        </g>
      ` : "";

      // Explore mode count badges on each sector
      const countBadgesMarkup = isExplore && zoneCounts ? `
        <g class="lp-counts-layer" pointer-events="none">
          ${fd.zones.map((z) => {
            const cnt = zoneCounts[z.id] || 0;
            const isSel = Boolean(guess && guess.floor === activeFloor && guess.zoneId === z.id);
            const r = cnt >= 10 ? 11.5 : 10;
            return `
              <g class="lp-count-badge${cnt === 0 ? " is-zero" : ""}${isSel ? " is-sel" : ""}">
                <circle cx="${z.cx}" cy="${z.cy}" r="${r}"></circle>
                <text x="${z.cx}" y="${z.cy + 3.5}" text-anchor="middle">${cnt}</text>
              </g>
            `;
          }).join("")}
        </g>
      ` : "";

      // Hall under Pyramid on -1 vs exterior Pyramid on 0/1/2
      const centerLandmark = activeFloor === -1
        ? `
          <g class="lp-closed-group" data-closed-msg="Hall Napoléon (accueil sous la Pyramide — hors exposition)">
            <rect x="242" y="128" width="112" height="52" rx="8" class="lp-hall-box"></rect>
            <polygon points="298,136 312,150 298,164 284,150" class="lp-pyr-shape"></polygon>
            <text x="298" y="175" text-anchor="middle" class="lp-sub-lbl">Hall Pyramide</text>
          </g>
        `
        : `
          <g class="lp-closed-group" data-closed-msg="Cour Napoléon & Pyramide (espace extérieur non cliquable)">
            <polygon points="298,132 316,150 298,168 280,150" class="lp-pyr-shape"></polygon>
            <line x1="280" y1="150" x2="316" y2="150" class="lp-pyr-line"></line>
            <line x1="298" y1="132" x2="298" y2="168" class="lp-pyr-line"></line>
            <text x="298" y="182" text-anchor="middle" class="lp-sub-lbl">Pyramide</text>
          </g>
        `;

      const denonN2Text = activeFloor === 2
        ? `<text x="295" y="236" text-anchor="middle" class="lp-closed-lbl">Aile Denon — pas de niveau 2</text>`
        : "";

      // Pins & dashed link on selection / reveal (quiz mode only)
      let markers = "";
      if (!isExplore) {
        if (guess && target) {
          markers += `<line x1="${guess.x}" y1="${guess.y}" x2="${target.x}" y2="${target.y}" stroke="#9c331c" stroke-width="2.2" stroke-dasharray="6 5" opacity="0.85" pointer-events="none"></line>`;
        }
        if (guess && (guess.floor === activeFloor || target)) {
          const sameFloor = guess.floor === activeFloor;
          markers += `<circle cx="${guess.x}" cy="${guess.y}" r="7.5" fill="#9c331c" stroke="#fff" stroke-width="2.5" opacity="${sameFloor ? "1" : "0.55"}" pointer-events="none"></circle>`;
          if (!sameFloor) {
            markers += `<text x="${guess.x}" y="${guess.y - 12}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#9c331c" pointer-events="none">Vous (Niv. ${guess.floor})</text>`;
          }
        }
        if (target && target.floor === activeFloor) {
          const tx = Math.max(105, Math.min(535, target.x));
          const ty = target.y < 60 ? target.y + 24 : target.y - 20;
          const estW = Math.max(145, target.label.length * 6.5 + 18);
          markers += `
            <circle cx="${target.x}" cy="${target.y}" r="8.5" fill="#1f7a43" stroke="#fff" stroke-width="2.6" pointer-events="none"></circle>
            <rect x="${(tx - estW / 2).toFixed(1)}" y="${(ty - 13).toFixed(1)}" width="${estW.toFixed(1)}" height="21" rx="5" fill="#1f7a43" pointer-events="none"></rect>
            <text x="${tx.toFixed(1)}" y="${(ty + 1).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#fff" pointer-events="none">${target.label}</text>
          `;
        }
      }

      svgWrap.innerHTML = `
        <svg viewBox="0 0 640 340" class="louvre-svg" role="img" aria-label="Plan architectural interactif du Palais du Louvre">
          <defs>
            <pattern id="${hatchId}" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="9" height="9" class="lp-hatch-bg"></rect>
              <line x1="0" y1="0" x2="0" y2="9" class="lp-hatch-line" stroke-width="2.4"></line>
            </pattern>
          </defs>

          <!-- Grounds & Seine -->
          <rect width="640" height="340" class="lp-ground"></rect>
          <path d="M 0 300 Q 220 293 430 299 T 640 296 L 640 340 L 0 340 Z" class="lp-seine lp-closed-group" data-closed-msg="La Seine — cliquez dans un secteur clair du palais"></path>
          <text x="320" y="326" text-anchor="middle" class="lp-river-lbl">LA SEINE</text>

          <!-- Compass -->
          <g transform="translate(26, 28)" class="lp-compass" pointer-events="none">
            <circle cx="0" cy="0" r="13" fill="none" stroke="currentColor" stroke-opacity="0.32" stroke-width="1"></circle>
            <path d="M 0 -8 L 3 2 L 0 0 L -3 2 Z" fill="currentColor" fill-opacity="0.72"></path>
            <text x="0" y="10" text-anchor="middle" font-size="8" font-weight="700" fill="currentColor" fill-opacity="0.62">N</text>
          </g>

          <!-- Cour Carrée (always exterior / closed) -->
          <rect x="472" y="74" width="84" height="148" class="lp-closed-shape" style="fill:url(#${hatchId})" data-closed-msg="Cour Carrée (cour extérieure non cliquable)"></rect>
          <text x="514" y="152" text-anchor="middle" class="lp-sub-lbl">Cour Carrée</text>

          <!-- Non-clickable closed / hatched zones for this floor -->
          ${closedMarkup}

          <!-- Open clickable sectors for this floor -->
          ${openMarkup}

          <!-- Center landmark & N2 notice -->
          ${centerLandmark}
          ${denonN2Text}

          <!-- Discreet optional Repères -->
          ${reperesMarkup}

          <!-- Explore count badges -->
          ${countBadgesMarkup}

          <!-- Pins & reveal -->
          ${markers}
        </svg>
      `;

      // Bind sector clicks & keyboard activation (Enter / Space)
      const selectZoneById = (zoneId, restoreFocus = false) => {
        if (!enabled) return;
        const z = getZone(activeFloor, zoneId);
        if (!z) return;
        hideToast();
        guess = {
          wing: z.wing,
          floor: activeFloor,
          zoneId: z.id,
          zoneName: z.name,
          rooms: z.rooms,
          x: z.cx,
          y: z.cy,
        };
        updateFloorTabs();
        renderSvg();
        if (restoreFocus) {
          const nextEl = svgWrap.querySelector(`.lp-sector[data-zone="${zoneId}"]`);
          if (nextEl) nextEl.focus();
        }
        if (typeof onGuessCallback === "function") {
          onGuessCallback({ ...guess });
        }
      };

      svgWrap.querySelectorAll(".lp-sector").forEach((el) => {
        el.addEventListener("click", () => selectZoneById(el.dataset.zone, false));
        el.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            selectZoneById(el.dataset.zone, true);
          }
        });
      });

      // Bind closed-zone feedback toast
      svgWrap.querySelectorAll("[data-closed-msg]").forEach((el) => {
        el.addEventListener("click", () => {
          if (!enabled) return;
          showToast(el.dataset.closedMsg);
        });
      });
    }

    function setFloor(f) {
      activeFloor = f;
      hideToast();
      updateFloorTabs();
      renderSvg();
    }

    updateReperesBtn();
    setFloor(0);

    return {
      reset() {
        enabled = true;
        guess = null;
        target = null;
        hideToast();
        setFloor(0);
      },
      reveal(parsedTarget) {
        enabled = false;
        target = parsedTarget;
        hideToast();
        setFloor(parsedTarget.floor);
      },
      setZoneCounts(countsObj) {
        zoneCounts = countsObj || null;
        updateFloorTabs();
        renderSvg();
      },
      selectZone(floor, zoneId, triggerCallback = true) {
        const z = getZone(floor, zoneId);
        if (!z) return false;
        activeFloor = floor;
        guess = {
          wing: z.wing,
          floor,
          zoneId: z.id,
          zoneName: z.name,
          rooms: z.rooms,
          x: z.cx,
          y: z.cy,
        };
        hideToast();
        updateFloorTabs();
        renderSvg();
        if (triggerCallback && typeof onGuessCallback === "function") {
          onGuessCallback({ ...guess });
        }
        return true;
      },
      getGuess: () => (guess ? { ...guess } : null),
      setFloor,
    };
  }

  function getAllZones() {
    const out = [];
    for (const fl of [-1, 0, 1, 2]) {
      const fd = FLOOR_DATA[String(fl)];
      if (!fd) continue;
      for (const z of fd.zones) {
        out.push({ floor: fl, id: z.id, wing: z.wing, name: z.name, rooms: z.rooms });
      }
    }
    return out;
  }

  window.LouvrePlan = {
    parseLouvreRoom,
    floorLabel,
    calcLouvreScore,
    createLouvreMap,
    getAllZones,
  };
})();
