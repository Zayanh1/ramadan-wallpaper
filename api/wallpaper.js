// api/wallpaper.js — ZERO DEPENDENCIES
// THE DOT ARC: 30 dots in a clean geometric arc with state parameter support

const US_STATES = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California",
  CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia",
  FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana",
  ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan",
  MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota",
  OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota",
  TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia",
  WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
  PR: "Puerto Rico",
};
const COUNTRY_ALIASES = { UK: "GB", USA: "US", UAE: "AE", KSA: "SA" };

// Fetch JSON with retries on transient failures: network errors, timeouts,
// HTTP 429/5xx, unparseable bodies, and Aladhan's in-body 5xx `code`.
async function fetchJSON(url, attempts = 3) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    if (i) await new Promise((r) => setTimeout(r, 300 * 2 ** i));
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (res.status === 429 || res.status >= 500)
        throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (typeof data.code === "number" && data.code >= 500)
        throw new Error(String(data.data || data.status || data.code));
      return data;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

// Resolve a city to coordinates + IANA timezone. Aladhan's own city geocoder
// is unreliable (returns 503 "Geocoding is temporarily unavailable" or
// placeholder coordinates), so we geocode with Open-Meteo instead.
const geoCache = new Map();
async function geocode(city, country, state) {
  const key = `${city}|${country}|${state}`.toLowerCase();
  if (geoCache.has(key)) return geoCache.get(key);

  const search = async (countryCode) => {
    const params = new URLSearchParams({ name: city, count: "20", language: "en" });
    if (countryCode) params.set("countryCode", countryCode);
    const data = await fetchJSON(
      `https://geocoding-api.open-meteo.com/v1/search?${params}`,
    );
    return data.results || [];
  };

  let cc = country.toUpperCase();
  cc = COUNTRY_ALIASES[cc] || cc;
  const isCode = /^[A-Z]{2}$/.test(cc);
  let results = await search(isCode ? cc : "");
  // Full country name given instead of a code (e.g. "United States")
  if (cc && !isCode) {
    const byName = results.filter(
      (r) => (r.country || "").toLowerCase() === country.toLowerCase(),
    );
    if (byName.length) results = byName;
  }

  let r;
  if (state) {
    const st = (US_STATES[state.toUpperCase()] || state).toLowerCase();
    r = results.find((x) => (x.admin1 || "").toLowerCase() === st);
  }
  // A country/state that doesn't fit the city is usually a stale form
  // default (e.g. city changed to "Dubai" but country still "US", state
  // "GA"). Only trust the filtered list when it agrees; otherwise take the
  // best worldwide match. Open-Meteo ranks by relevance/population.
  if (!r && !state && results.length) r = results[0];
  if (!r) r = (await search(""))[0] || results[0];
  const loc = r
    ? { lat: r.latitude, lon: r.longitude, tz: r.timezone || "UTC" }
    : null;
  if (loc) geoCache.set(key, loc);
  return loc;
}

async function getPrayerTimes(loc, { city, country, state }, date) {
  const d = date.getDate(),
    m = date.getMonth() + 1,
    y = date.getFullYear();
  let url;
  if (loc) {
    url = `https://api.aladhan.com/v1/timings/${d}-${m}-${y}?latitude=${loc.lat}&longitude=${loc.lon}&method=4&timezonestring=${encodeURIComponent(loc.tz)}`;
  } else {
    // Fallback: let Aladhan geocode the city itself.
    const cityQuery = state ? `${city}, ${state}` : city;
    url = `https://api.aladhan.com/v1/timingsByCity/${d}-${m}-${y}?city=${encodeURIComponent(cityQuery)}&country=${encodeURIComponent(country || "")}&method=4`;
  }
  const data = await fetchJSON(url);
  if (data.code !== 200)
    throw new Error(
      loc
        ? "Prayer times unavailable: " + (data.data || data.status)
        : "City not found: " + city,
    );
  return data.data;
}

// Days from `localDate` (a Date whose Y/M/D are the city's local calendar date)
// until 1 Ramadan, using the Umm al-Qura calendar (same basis as method=4).
function daysUntilRamadan(localDate) {
  const fmt = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", {
    timeZone: "UTC",
    day: "numeric",
    month: "numeric",
  });
  let t = Date.UTC(
    localDate.getFullYear(),
    localDate.getMonth(),
    localDate.getDate(),
  );
  for (let i = 0; i <= 400; i++, t += 86400000) {
    const p = Object.fromEntries(
      fmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]),
    );
    if (p.month === "9" && p.day === "1") return i;
  }
  return 0;
}

function parseHHMM(str) {
  const [h, m] = str.split(" ")[0].split(":").map(Number);
  return { h, m };
}
function fmt12(h, m) {
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
function toAr(n) {
  return String(n).replace(/[0-9]/g, (d) => "٠١٢٣٤٥٦٧٨٩"[d]);
}
function xe(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
const SKY = {
  night: ["#010510", "#020C1E", "#030A16"],
  predawn: ["#030818", "#0A1438", "#0E1A42"],
  dawn: ["#180E30", "#4A1E4A", "#AA3828"],
  day: ["#0A1640", "#163060", "#1A3A70"],
  sunset: ["#180818", "#5A2010", "#C05028"],
  dusk: ["#060416", "#0C0820", "#080618"],
};
// Sky phase from the city's actual prayer/sun times (minutes since midnight),
// so e.g. a 5:25 PM winter sunset isn't drawn as daylight until 6 PM.
function skyPhase(nowMin, t) {
  const m = (s) => {
    const { h, m } = parseHHMM(s);
    return h * 60 + m;
  };
  const fajr = m(t.Fajr),
    sunrise = m(t.Sunrise),
    maghrib = m(t.Maghrib),
    isha = m(t.Isha);
  if (nowMin < fajr || nowMin >= isha) return "night";
  if (nowMin < sunrise) return "predawn";
  if (nowMin < sunrise + 75) return "dawn";
  if (nowMin < maghrib - 60) return "day";
  if (nowMin < maghrib + 20) return "sunset";
  return "dusk";
}
function isNight(phase) {
  return phase === "night" || phase === "predawn" || phase === "dusk";
}
function makeStars(W, H) {
  let s = 54321;
  const rn = () => {
    s = (s * 1664525 + 1013904223) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  return Array.from({ length: 65 }, () => ({
    x: rn() * W,
    y: rn() * H * 0.52,
    r: rn() * 1.6 + 0.4,
    op: rn() * 0.5 + 0.15,
  }));
}

const SIZES = {
  iphone16pro: [1206, 2622],
  iphone16: [1179, 2556],
  iphone15: [1179, 2556],
  iphone14: [1170, 2532],
  iphone13: [1170, 2532],
  iphone12: [1170, 2532],
  s24ultra: [1440, 3088],
  s24: [1080, 2340],
  pixel8: [1080, 2400],
  default: [1179, 2556],
};

function buildSVG({
  W,
  H,
  todayIftar,
  tomorrowSuhoor,
  hijriDate,
  ramadanDay,
  city,
  phase,
  gregorianDate,
  daysToRamadan = 0,
  isEid = false,
}) {
  const sky = SKY[phase] || SKY.night;
  const night = isNight(phase);
  const stars = makeStars(W, H);

  // Layout — FIXED positioning (removed your +200 hack)
  const PAD = W * 0.068;
  const CW = W - PAD * 2;
  const BOTTOM_ANCHOR = H * 0.968;
  const GAP = H * 0.02;
  const TIME_H = H * 0.13;
  const DOT_ARC_H = H * 0.24;
  const HIJRI_H = H * 0.048;

  const SUHOOR_Y = BOTTOM_ANCHOR - TIME_H;
  const IFTAR_Y = SUHOOR_Y - GAP - TIME_H;
  const DIVIDER_Y = IFTAR_Y - GAP * 0.8;
  const DOT_ARC_Y = DIVIDER_Y - GAP * 0.5 - DOT_ARC_H; // No +200, proper calculation
  const HIJRI_Y = DOT_ARC_Y - GAP * 0.9;

  const FS = {
    hijri: W * 0.04,
    rowLabel: W * 0.03,
    rowAr: W * 0.046,
    rowTime: W * 0.092,
    city: W * 0.022,
    ramadan: W * 0.14,
    dayLabel: W * 0.024,
  };

  // ── DOT ARC: YOUR parabolic curve formula ─────────────────────────────────
  const ARC_X_START = PAD + CW * 0.06;
  const ARC_X_END = PAD + CW * 0.94;
  const ARC_X_SPAN = ARC_X_END - ARC_X_START;
  const DOT_X_STEP = ARC_X_SPAN / 29;

  // Your exact Y formula
  const ARC_Y_TOP = DOT_ARC_Y + DOT_ARC_H * 0.28;
  const ARC_Y_BOT = DOT_ARC_Y + DOT_ARC_H * 0.88;
  const ARC_DEPTH = (ARC_Y_BOT - ARC_Y_TOP) * 0.42;

  const dots = [];
  for (let i = 0; i < 30; i++) {
    const x = ARC_X_START + i * DOT_X_STEP;
    const normX = (i - 14.5) / 14.5;
    const y = ARC_Y_TOP - ARC_DEPTH * (1 - normX * normX);
    dots.push({ x, y, day: i + 1 });
  }

  // ── SVG START ──────────────────────────────────────────────────────────────
  let o = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0%"   stop-color="${sky[0]}"/>
  <stop offset="48%"  stop-color="${sky[1]}"/>
  <stop offset="100%" stop-color="${sky[2]}"/>
</linearGradient>
<linearGradient id="gT" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0%" stop-color="#F0D878"/><stop offset="100%" stop-color="#C8941E"/>
</linearGradient>
<linearGradient id="bT" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0%" stop-color="#C0D8FF"/><stop offset="100%" stop-color="#7AA0E0"/>
</linearGradient>
<filter id="tGlow" x="-50%" y="-50%" width="200%" height="200%">
  <feGaussianBlur stdDeviation="8" result="b"/>
  <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
</filter>
<filter id="mF" x="-80%" y="-80%" width="260%" height="260%">
  <feGaussianBlur stdDeviation="20" result="b"/>
  <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
</filter>
<filter id="tG" x="-20%" y="-30%" width="140%" height="160%">
  <feGaussianBlur stdDeviation="5" result="b"/>
  <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
</filter>
</defs>

<rect width="${W}" height="${H}" fill="url(#sky)"/>
`;

  // Stars
  if (night)
    for (const s of stars)
      o += `<circle cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="${s.r.toFixed(1)}" fill="rgba(255,248,220,${s.op.toFixed(2)})"/>`;

  // Background geometric tile
  {
    const PS = W * 0.16;
    o += `<g opacity="0.025" stroke="#D4A847" stroke-width="0.8" fill="none">`;
    const star8 = (cx, cy, r1, r2) => {
      let p = "";
      for (let i = 0; i < 16; i++) {
        const r = i % 2 === 0 ? r1 : r2,
          a = (i * Math.PI) / 8 - Math.PI / 2;
        p += `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)} `;
      }
      return p.trim();
    };
    for (let gx = PS / 2; gx < W + PS; gx += PS)
      for (let gy = PS / 2; gy < H * 0.55; gy += PS)
        o += `<polygon points="${star8(gx, gy, PS * 0.4, PS * 0.18)}"/>`;
    o += `</g>`;
  }

  // Crescent moon
  if (night) {
    const MX = W * 0.74,
      MY = H * 0.078,
      MR = W * 0.055;
    o += `<g filter="url(#mF)">
  <circle cx="${MX.toFixed(0)}" cy="${MY.toFixed(0)}" r="${(MR * 1.9).toFixed(1)}" fill="rgba(240,210,90,0.05)"/>
  <circle cx="${MX.toFixed(0)}" cy="${MY.toFixed(0)}" r="${MR.toFixed(1)}" fill="#EDD060"/>
  <circle cx="${(MX + MR * 0.54).toFixed(1)}" cy="${(MY - MR * 0.2).toFixed(1)}" r="${(MR * 0.79).toFixed(1)}" fill="${sky[0]}"/>
</g>`;
    const decorStars = [
      [W * 0.84, H * 0.048, W * 0.009, 0.55],
      [W * 0.62, H * 0.04, W * 0.007, 0.45],
      [W * 0.8, H * 0.028, W * 0.006, 0.38],
    ];
    for (const [sx, sy, sr, so] of decorStars) {
      let p = "";
      for (let i = 0; i < 16; i++) {
        const r = i % 2 === 0 ? sr : sr * 0.42,
          a = (i * Math.PI) / 8 - Math.PI / 2;
        p += `${(sx + r * Math.cos(a)).toFixed(1)},${(sy + r * Math.sin(a)).toFixed(1)} `;
      }
      o += `<polygon points="${p.trim()}" fill="rgba(240,220,120,${so})"/>`;
    }
  }

  o += `<ellipse cx="${W / 2}" cy="${H}" rx="${W * 0.8}" ry="${H * 0.18}" fill="rgba(160,110,20,0.04)"/>`;

  // HIJRI DATE
  o += `<text x="${W / 2}" y="${(HIJRI_Y + FS.hijri * 0.75).toFixed(0)}" text-anchor="middle"
  font-size="${FS.hijri.toFixed(0)}" font-weight="400" fill="rgba(212,168,71,0.70)" letter-spacing="1">${xe(hijriDate)}</text>`;

  // ═══ DOT ARC ═══════════════════════════════════════════════════════════════

  // رمضان word — FIXED Arabic encoding
  o += `<text x="${W / 2}" y="${(DOT_ARC_Y + DOT_ARC_H * 0.35).toFixed(0)}" text-anchor="middle"
  font-size="${FS.ramadan.toFixed(0)}" font-weight="200" fill="rgba(212,168,71,0.12)" letter-spacing="4">رمضان</text>`;

  // Connecting arc path
  const first = dots[0],
    last = dots[29],
    mid = dots[14];
  o += `<path d="M ${first.x.toFixed(1)},${first.y.toFixed(1)} Q ${mid.x.toFixed(1)},${mid.y.toFixed(1)} ${last.x.toFixed(1)},${last.y.toFixed(1)}" fill="none" stroke="rgba(212,168,71,0.10)" stroke-width="1"/>`;

  // The 30 dots
  for (const d of dots) {
    if (d.day < ramadanDay) {
      o += `<circle cx="${d.x.toFixed(1)}" cy="${d.y.toFixed(1)}" r="${(W * 0.012).toFixed(1)}" fill="rgba(212,168,71,0.80)"/>`;
    } else if (d.day === ramadanDay) {
      o += `<circle cx="${d.x.toFixed(1)}" cy="${d.y.toFixed(1)}" r="${(W * 0.016).toFixed(1)}" fill="#F0D060" filter="url(#tGlow)"/>`;
    } else {
      o += `<circle cx="${d.x.toFixed(1)}" cy="${d.y.toFixed(1)}" r="${(W * 0.01).toFixed(1)}" fill="rgba(255,255,255,0.03)" stroke="rgba(212,168,71,0.20)" stroke-width="1"/>`;
    }
  }

  // Day label
  o += `<text x="${W / 2}" y="${(DOT_ARC_Y + DOT_ARC_H * 0.98).toFixed(0)}" text-anchor="middle"
  font-size="${FS.dayLabel.toFixed(0)}" font-weight="300" fill="rgba(255,255,255,0.18)" letter-spacing="5">${gregorianDate} • ${
    ramadanDay > 0
      ? `DAY ${ramadanDay}/30`
      : isEid
        ? "EID MUBARAK"
        : daysToRamadan === 1
          ? "RAMADAN BEGINS TOMORROW"
          : daysToRamadan < 1
            ? "RAMADAN BEGINS SOON"
            : `RAMADAN IN ${daysToRamadan} DAYS`
  }</text>`;

  // DIVIDER
  {
    const DY = (DIVIDER_Y + GAP * 0.4).toFixed(0);
    const DW = CW * 0.38;
    o += `<line x1="${(W / 2 - DW / 2).toFixed(0)}" y1="${DY}" x2="${(W / 2 + DW / 2).toFixed(0)}" y2="${DY}" stroke="rgba(212,168,71,0.18)" stroke-width="1"/>`;
    let sp = "";
    const sr1 = W * 0.006,
      sr2 = sr1 * 0.42;
    for (let i = 0; i < 16; i++) {
      const r = i % 2 === 0 ? sr1 : sr2,
        a = (i * Math.PI) / 8 - Math.PI / 2;
      sp += `${(W / 2 + r * Math.cos(a)).toFixed(1)},${(parseFloat(DY) + r * Math.sin(a)).toFixed(1)} `;
    }
    o += `<polygon points="${sp.trim()}" fill="rgba(212,168,71,0.35)"/>`;
  }

  // IFTAR ROW
  {
    const MID = IFTAR_Y + TIME_H / 2;
    o += `
<text x="${PAD}" y="${(MID - FS.rowAr * 0.55).toFixed(0)}"
  font-size="${FS.rowLabel.toFixed(0)}" font-weight="300" fill="rgba(255,255,255,0.32)" letter-spacing="4">IFTAR  TODAY</text>
<text x="${PAD}" y="${(MID + FS.rowAr * 0.75).toFixed(0)}"
  font-size="${FS.rowAr.toFixed(0)}" font-weight="400" fill="rgba(212,168,71,0.55)">الإفطار</text>
<text x="${W - PAD}" y="${(MID + FS.rowTime * 0.35).toFixed(0)}" text-anchor="end"
  font-size="${FS.rowTime.toFixed(0)}" font-weight="200" fill="url(#gT)" filter="url(#tG)" letter-spacing="-0.5">${xe(fmt12(todayIftar.h, todayIftar.m))}</text>`;
  }

  // SUHOOR ROW
  {
    const MID = SUHOOR_Y + TIME_H / 2;
    o += `
<text x="${PAD}" y="${(MID - FS.rowAr * 0.55).toFixed(0)}"
  font-size="${FS.rowLabel.toFixed(0)}" font-weight="300" fill="rgba(255,255,255,0.32)" letter-spacing="4">SUHOOR  TOMORROW</text>
<text x="${PAD}" y="${(MID + FS.rowAr * 0.75).toFixed(0)}"
  font-size="${FS.rowAr.toFixed(0)}" font-weight="400" fill="rgba(140,180,255,0.50)">السحور</text>
<text x="${W - PAD}" y="${(MID + FS.rowTime * 0.35).toFixed(0)}" text-anchor="end"
  font-size="${FS.rowTime.toFixed(0)}" font-weight="200" fill="url(#bT)" filter="url(#tG)" letter-spacing="-0.5">${xe(fmt12(tomorrowSuhoor.h, tomorrowSuhoor.m))}</text>`;
  }

  // City
  o += `<text x="${W / 2}" y="${(BOTTOM_ANCHOR + FS.city * 0.1).toFixed(0)}" text-anchor="middle"
  font-size="${FS.city.toFixed(0)}" font-weight="300" fill="rgba(255,255,255,0.13)" letter-spacing="4">${xe(city.toUpperCase())}</text>`;

  o += `</svg>`;
  return o;
}

module.exports = async function handler(req, res) {
  const city = (req.query.city || "Dubai").trim();
  const country = (req.query.country || "").trim();
  const state = (req.query.state || "").trim();
  const model = (req.query.model || "iphone15").toLowerCase();
  const [W, H] = SIZES[model] || SIZES.default;

  try {
    // Always work in UTC on the server; derive the city's local time from the
    // IANA timezone that the aladhan API returns in meta.timezone.
    const nowUtc = new Date();

    // Helper: given an IANA timezone string, return a plain Date whose
    // .getFullYear()/.getMonth()/.getDate() reflect the city's LOCAL calendar date.
    function localDateInTz(utcDate, tz) {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(utcDate);
      const get = (t) => parseInt(parts.find((p) => p.type === t).value);
      return new Date(get("year"), get("month") - 1, get("day"));
    }

    // Helper: minutes since local midnight in an IANA timezone.
    function localMinutesInTz(utcDate, tz) {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: tz,
        hour: "numeric",
        minute: "numeric",
        hourCycle: "h23",
      }).formatToParts(utcDate);
      const get = (t) => parseInt(parts.find((p) => p.type === t).value);
      return get("hour") * 60 + get("minute");
    }

    const query = { city, country, state };
    let loc = null;
    try {
      loc = await geocode(city, country, state);
    } catch {
      // Geocoder down — fall through to Aladhan's city lookup.
    }

    let cityTz = loc ? loc.tz : null;
    let todayData;
    if (!cityTz) {
      // Fallback path: learn the timezone from Aladhan's response.
      const utcToday = new Date(
        nowUtc.getUTCFullYear(), nowUtc.getUTCMonth(), nowUtc.getUTCDate(),
      );
      todayData = await getPrayerTimes(null, query, utcToday);
      cityTz = todayData.meta.timezone || "UTC";
      if (localDateInTz(nowUtc, cityTz).getTime() !== utcToday.getTime())
        todayData = null;
    }

    const localToday = localDateInTz(nowUtc, cityTz);
    const localTomorrow = new Date(localToday);
    localTomorrow.setDate(localToday.getDate() + 1);

    let tomorrowData;
    [todayData, tomorrowData] = await Promise.all([
      todayData || getPrayerTimes(loc, query, localToday),
      getPrayerTimes(loc, query, localTomorrow),
    ]);

    const todayIftar = parseHHMM(todayData.timings.Maghrib);
    const tomorrowSuhoor = parseHHMM(tomorrowData.timings.Fajr);
    const h = todayData.date.hijri;
    const isRamadan = Number(h.month.number) === 9;
    // Outside Ramadan, no dots are filled and the label counts down instead.
    const ramadanDay = isRamadan ? parseInt(h.day) || 1 : 0;
    const daysToRamadan = isRamadan ? 0 : daysUntilRamadan(localToday);
    // Eid al-Fitr: first 3 days of Shawwal.
    const isEid = Number(h.month.number) === 10 && parseInt(h.day) <= 3;
    const hijriDate = `${toAr(h.day)} ${h.month.ar} ${toAr(h.year)}`;
    // Sky colour from the city's LOCAL time vs. today's actual sun times.
    const phase = skyPhase(localMinutesInTz(nowUtc, cityTz), todayData.timings);

    const formattedGregorian = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(localToday).toUpperCase();

    const svg = buildSVG({
      W,
      H,
      todayIftar,
      tomorrowSuhoor,
      hijriDate,
      ramadanDay,
      city,
      phase,
      gregorianDate: formattedGregorian,
      daysToRamadan,
      isEid,
    });

    // Convert SVG to PNG using resvg (handles fonts properly)
    const { Resvg } = require("@resvg/resvg-js");
    const path = require("path");
    const fs = require("fs");

    const candidateFonts = [
      path.join(__dirname, "../fonts/CormorantGaramond-Variable.ttf"),
      path.join(__dirname, "../fonts/Amiri-Regular.ttf"),
      path.join(process.cwd(), "fonts/CormorantGaramond-Variable.ttf"),
      path.join(process.cwd(), "fonts/Amiri-Regular.ttf"),
      "./fonts/CormorantGaramond-Variable.ttf",
      "./fonts/Amiri-Regular.ttf",
    ];
    const fontFiles = [...new Set(candidateFonts.filter((f) => fs.existsSync(f)))];

    const resvg = new Resvg(svg, {
      fitTo: { mode: "width", value: W },
      font: {
        loadSystemFonts: false,
        fontFiles: fontFiles.length > 0 ? fontFiles : undefined,
        defaultFontFamily: "Cormorant Garamond, Amiri",
      },
    });
    const pngData = resvg.render();
    const pngBuffer = pngData.asPng();

    res.setHeader("Content-Type", "image/png");
    res.setHeader(
      "Cache-Control",
      "no-store, no-cache, must-revalidate, max-age=0",
    );
    res.status(200).send(pngBuffer);
  } catch (err) {
    // Return error as PNG
    // Full phone-sized image so a failure never becomes a tiny wallpaper.
    console.error("wallpaper error:", err);
    const errorSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      <rect width="${W}" height="${H}" fill="#060818"/>
      <text x="${W / 2}" y="${H * 0.45}" text-anchor="middle" fill="#D4A847" font-size="${W * 0.05}">Couldn't load prayer times</text>
      <text x="${W / 2}" y="${H * 0.45 + W * 0.07}" text-anchor="middle" fill="rgba(255,255,255,0.5)" font-size="${W * 0.03}">${xe(err.message || "Unknown error")}</text>
      <text x="${W / 2}" y="${H * 0.45 + W * 0.12}" text-anchor="middle" fill="rgba(255,255,255,0.35)" font-size="${W * 0.026}">${xe(city.toUpperCase())}</text>
    </svg>`;

    try {
      const { Resvg } = require("@resvg/resvg-js");
      const path = require("path");
      const fs = require("fs");
      const fontFiles = [
        path.join(__dirname, "../fonts/CormorantGaramond-Variable.ttf"),
        path.join(process.cwd(), "fonts/CormorantGaramond-Variable.ttf"),
      ].filter((f) => fs.existsSync(f));
      const resvg = new Resvg(errorSvg, {
        fitTo: { mode: "width", value: W },
        font: {
          loadSystemFonts: false,
          fontFiles: fontFiles.slice(0, 1),
          defaultFontFamily: "Cormorant Garamond",
        },
      });
      const errPng = resvg.render().asPng();
      res.setHeader("Content-Type", "image/png");
      res.status(200).send(errPng);
    } catch {
      res.setHeader("Content-Type", "text/plain");
      res.status(500).send("Error generating wallpaper");
    }
  }
};
